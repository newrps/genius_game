use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        Path, Query, State,
    },
    response::{IntoResponse, Json},
    routing::get,
    Router,
};
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::{broadcast, RwLock};
use tower_http::cors::{Any, CorsLayer};
use tower_http::trace::TraceLayer;

#[derive(Clone)]
struct AppState {
    rooms: Arc<RwLock<HashMap<String, Arc<Room>>>>,
}

struct Room {
    id: String,
    game: String,
    seed: u64,
    capacity: u8,
    tx: broadcast::Sender<String>,
    players: RwLock<HashMap<String, PlayerInfo>>,
    created_at: Instant,
    last_empty_since: RwLock<Option<Instant>>,
}

#[derive(Serialize, Clone, Debug)]
struct PlayerInfo {
    id: String,
    name: String,
    /// 입장 시각 (Unix epoch millis) — dealer 결정에 사용
    joined_at: u64,
    last_state: Option<serde_json::Value>,
}

#[derive(Serialize)]
struct RoomDto {
    id: String,
    game: String,
    seed: u64,
    capacity: u8,
    players: Vec<PlayerInfo>,
}

impl Room {
    fn snapshot(&self, players: Vec<PlayerInfo>) -> RoomDto {
        RoomDto {
            id: self.id.clone(),
            game: self.game.clone(),
            seed: self.seed,
            capacity: self.capacity,
            players,
        }
    }
}

#[derive(Deserialize)]
struct CreateRoomReq {
    game: String,
    #[serde(default)]
    capacity: Option<u8>,
}

#[derive(Deserialize)]
struct ListQuery {
    game: Option<String>,
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    dotenvy::dotenv().ok();
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "info,ps_genius_backend=debug,tower_http=info".into()),
        )
        .init();

    let port: u16 = std::env::var("PORT")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(8775);

    let state = Arc::new(AppState {
        rooms: Arc::new(RwLock::new(HashMap::new())),
    });

    // 빈 방 GC: 90초 이상 비어있던 방 제거
    {
        let s = state.clone();
        tokio::spawn(cleanup_loop(s));
    }

    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any);

    let app = Router::new()
        .route("/api/health", get(|| async { "ok" }))
        .route("/api/rooms", get(list_rooms).post(create_room))
        .route("/api/rooms/:id", get(get_room))
        .route("/ws/room/:id", get(ws_room))
        .with_state(state)
        .layer(cors)
        .layer(TraceLayer::new_for_http());

    let addr = format!("0.0.0.0:{port}");
    tracing::info!("ps_genius backend listening on http://{addr}");
    let listener = tokio::net::TcpListener::bind(&addr).await?;
    axum::serve(listener, app).await?;
    Ok(())
}

async fn list_rooms(
    State(state): State<Arc<AppState>>,
    Query(q): Query<ListQuery>,
) -> Json<Vec<RoomDto>> {
    let r = state.rooms.read().await;
    let mut out = Vec::with_capacity(r.len());
    for room in r.values() {
        if let Some(g) = q.game.as_deref() {
            if room.game != g {
                continue;
            }
        }
        let players: Vec<PlayerInfo> = room.players.read().await.values().cloned().collect();
        // 사람 없는 방은 목록에서 숨김
        if players.is_empty() {
            continue;
        }
        out.push(room.snapshot(players));
    }
    Json(out)
}

async fn create_room(
    State(state): State<Arc<AppState>>,
    Json(req): Json<CreateRoomReq>,
) -> Result<Json<RoomDto>, (axum::http::StatusCode, &'static str)> {
    if req.game.is_empty() || req.game.len() > 32 {
        return Err((axum::http::StatusCode::BAD_REQUEST, "invalid game"));
    }
    let id = nanoid::nanoid!(6);
    let seed: u64 = rand_u64();
    let (tx, _) = broadcast::channel(256);
    let now = Instant::now();
    let room = Arc::new(Room {
        id: id.clone(),
        game: req.game.clone(),
        seed,
        capacity: req.capacity.unwrap_or(2).clamp(2, 8),
        tx,
        players: RwLock::new(HashMap::new()),
        created_at: now,
        last_empty_since: RwLock::new(Some(now)),
    });
    state.rooms.write().await.insert(id.clone(), room.clone());
    tracing::info!("room created: {id} game={} seed={seed}", req.game);
    Ok(Json(room.snapshot(vec![])))
}

async fn get_room(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Result<Json<RoomDto>, (axum::http::StatusCode, &'static str)> {
    let r = state.rooms.read().await;
    let room = r
        .get(&id)
        .ok_or((axum::http::StatusCode::NOT_FOUND, "room not found"))?;
    let players = room.players.read().await.values().cloned().collect();
    Ok(Json(room.snapshot(players)))
}

async fn ws_room(
    ws: WebSocketUpgrade,
    Path(id): Path<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_ws(socket, id, state))
}

async fn handle_ws(socket: WebSocket, room_id: String, state: Arc<AppState>) {
    let room = match state.rooms.read().await.get(&room_id).cloned() {
        Some(r) => r,
        None => {
            tracing::warn!("ws connect to missing room {room_id}");
            return;
        }
    };

    let (mut sender, mut receiver) = socket.split();
    let player_id = nanoid::nanoid!(8);
    let player_name = format!("Player-{}", &player_id[..4]);

    let joined_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    {
        let mut p = room.players.write().await;
        p.insert(
            player_id.clone(),
            PlayerInfo {
                id: player_id.clone(),
                name: player_name.clone(),
                joined_at,
                last_state: None,
            },
        );
    }
    // 사람이 들어왔으니 empty 타이머 해제
    *room.last_empty_since.write().await = None;

    let players = room.players.read().await.values().cloned().collect::<Vec<_>>();
    let welcome = serde_json::json!({
        "type": "welcome",
        "you": player_id,
        "seed": room.seed,
        "room": room.snapshot(players),
    });
    let _ = sender.send(Message::Text(welcome.to_string())).await;

    let join_msg = serde_json::json!({
        "type": "join",
        "player": { "id": player_id, "name": player_name, "joined_at": joined_at },
    });
    let _ = room.tx.send(join_msg.to_string());

    let mut rx = room.tx.subscribe();
    let mut send_task = tokio::spawn(async move {
        while let Ok(msg) = rx.recv().await {
            if sender.send(Message::Text(msg)).await.is_err() {
                break;
            }
        }
    });

    let tx = room.tx.clone();
    let pid = player_id.clone();
    let room_for_recv = room.clone();
    let mut recv_task = tokio::spawn(async move {
        while let Some(Ok(msg)) = receiver.next().await {
            match msg {
                Message::Text(t) => {
                    let mut v: serde_json::Value = match serde_json::from_str(&t) {
                        Ok(v) => v,
                        Err(_) => continue,
                    };
                    if let Some(obj) = v.as_object_mut() {
                        obj.insert("from".into(), serde_json::Value::String(pid.clone()));
                    }
                    if v.get("type").and_then(|x| x.as_str()) == Some("state") {
                        if let Some(snap) = v.get("snapshot") {
                            let mut p = room_for_recv.players.write().await;
                            if let Some(info) = p.get_mut(&pid) {
                                info.last_state = Some(snap.clone());
                            }
                        }
                    }
                    let _ = tx.send(v.to_string());
                }
                Message::Close(_) => break,
                _ => {}
            }
        }
    });

    tokio::select! {
        _ = (&mut send_task) => recv_task.abort(),
        _ = (&mut recv_task) => send_task.abort(),
    }

    let now_empty = {
        let mut p = room.players.write().await;
        p.remove(&player_id);
        p.is_empty()
    };
    let leave_msg = serde_json::json!({
        "type": "leave",
        "player": { "id": player_id, "name": player_name },
    });
    let _ = room.tx.send(leave_msg.to_string());

    if now_empty {
        *room.last_empty_since.write().await = Some(Instant::now());
        // 즉시 삭제 X — 90초 grace 동안 재연결(새로고침) 가능. GC가 그 후 정리.
    }
}

async fn cleanup_loop(state: Arc<AppState>) {
    let mut tick = tokio::time::interval(Duration::from_secs(30));
    tick.tick().await; // 첫 즉시 발화 소비
    loop {
        tick.tick().await;
        let mut to_remove = Vec::new();
        {
            let r = state.rooms.read().await;
            for (id, room) in r.iter() {
                let n = room.players.read().await.len();
                if n > 0 {
                    continue;
                }
                let empty_since = room.last_empty_since.read().await.unwrap_or(room.created_at);
                if empty_since.elapsed() > Duration::from_secs(90) {
                    to_remove.push(id.clone());
                }
            }
        }
        if !to_remove.is_empty() {
            let mut w = state.rooms.write().await;
            for id in &to_remove {
                w.remove(id);
            }
            tracing::info!("GC removed {} empty rooms", to_remove.len());
        }
    }
}

fn rand_u64() -> u64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.subsec_nanos() as u64 ^ (d.as_secs() as u64).rotate_left(17))
        .unwrap_or(0);
    nanos ^ 0x9E37_79B9_7F4A_7C15
}
