# 🧠 Ps 지니어스

웹 기반 두뇌 게임 모음 — 솔로 플레이 + 친구 매칭. 모티브: tvN 〈더 지니어스〉.

## 게임 라인업

| 게임 | 인원 | 솔로/멀티 | 난이도 |
|---|---|---|---|
| 🃏 결!합! | 1인 | 솔로 | 보통 |
| ⚫⚪ 흑과 백 | 2인 | 멀티 | 쉬움 |
| 🐘 십이장기 | 2인 | 멀티 | 보통 |
| 🎲 인디언 홀덤 | 3~5인 | 멀티 | 어려움 |
| ♟️ 장기말 | 2인 | 멀티 | 어려움 |

## 구성

```
backend/   Rust (axum + WebSocket) — 룸 + 메시지 릴레이
frontend/  SvelteKit + 정적 빌드 — 게임 UI
```

## 실행

```bash
# 로컬
cd backend  && cargo run    # → :8775
cd frontend && npm install && npm run dev  # → :5179

# docker
docker compose up -d --build  # → :18085
```

## 환경변수

| 키 | 설명 |
|----|------|
| `PORT` | 백엔드 포트 (기본 8775) |
| `HOST_PORT` | 프론트 호스트 포트 (기본 18085) |

## API

| 경로 | 설명 |
|------|------|
| `GET /api/health` | 헬스체크 |
| `GET /api/rooms?game=<id>` | 룸 목록 (game 필터) |
| `POST /api/rooms` | 룸 생성 `{ "game": "...", "capacity": 2 }` |
| `GET /api/rooms/:id` | 룸 상세 |
| `WS /ws/room/:id` | 게임 WebSocket 채널 |
