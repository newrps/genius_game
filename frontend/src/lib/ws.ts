import { writable, type Writable } from 'svelte/store';

export type Player = { id: string; name: string; joined_at?: number };
export type RoomInfo = {
  id: string;
  game: string;
  seed: number;
  capacity: number;
  players: Player[];
};

export type WsMsg = Record<string, any> & { type: string };

export type WsState = {
  status: 'connecting' | 'open' | 'closed' | 'error';
  you: string | null;
  room: RoomInfo | null;
  players: Player[];
};

export type GameWs = {
  state: Writable<WsState>;
  messages: Writable<WsMsg[]>;
  send: (msg: WsMsg) => void;
  close: () => void;
};

export function connectRoom(roomId: string, onMsg?: (m: WsMsg) => void): GameWs {
  const state = writable<WsState>({
    status: 'connecting',
    you: null,
    room: null,
    players: []
  });
  const messages = writable<WsMsg[]>([]);
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}/ws/room/${roomId}`);

  ws.addEventListener('open', () => {
    state.update((s) => ({ ...s, status: 'open' }));
  });

  ws.addEventListener('error', () => {
    state.update((s) => ({ ...s, status: 'error' }));
  });

  ws.addEventListener('close', () => {
    state.update((s) => ({ ...s, status: 'closed' }));
  });

  ws.addEventListener('message', (ev) => {
    let msg: WsMsg;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    messages.update((arr) => {
      const next = arr.concat(msg);
      return next.length > 200 ? next.slice(-200) : next;
    });

    if (msg.type === 'welcome') {
      state.update((s) => ({
        ...s,
        you: msg.you,
        room: msg.room,
        players: msg.room?.players ?? []
      }));
    } else if (msg.type === 'join') {
      state.update((s) => ({
        ...s,
        players: [...s.players.filter((p) => p.id !== msg.player.id), msg.player]
      }));
    } else if (msg.type === 'leave') {
      state.update((s) => ({
        ...s,
        players: s.players.filter((p) => p.id !== msg.player.id)
      }));
    }

    onMsg?.(msg);
  });

  return {
    state,
    messages,
    send(msg) {
      if (ws.readyState !== WebSocket.OPEN) return;
      ws.send(JSON.stringify(msg));
    },
    close() {
      ws.close();
    }
  };
}
