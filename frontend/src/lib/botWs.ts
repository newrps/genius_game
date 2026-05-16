// 솔로 모드용 가짜 WebSocket — 봇 상대 시뮬레이션
import { writable, type Writable } from 'svelte/store';
import type { GameWs, WsMsg, WsState, RoomInfo } from './ws';

export type BotStrategy = {
  /** 사용자 메시지 받고 봇이 보낼 메시지 (또는 null) 반환. seed 기반 결정적이거나 무작위 가능. */
  respondTo: (msg: WsMsg, ctx: { seed: number; you: string; bot: string }) => WsMsg | WsMsg[] | null;
};

export type BotConfig = {
  difficulty?: 'easy' | 'medium' | 'hard';
  reactionMs?: [number, number]; // 응답 지연 범위
};

export function createBotWs(gameId: string, strategy: BotStrategy, config: BotConfig = {}): GameWs {
  const fakeYou = 'me';
  const fakeBot = 'bot';
  const seed = Math.floor(Math.random() * 0x7fffffff);
  const reaction = config.reactionMs ?? [400, 1100];

  const room: RoomInfo = {
    id: 'solo',
    game: gameId,
    seed,
    capacity: 2,
    players: [
      { id: fakeYou, name: '나', joined_at: Date.now() },
      { id: fakeBot, name: '봇', joined_at: Date.now() + 1 }
    ]
  };

  const state: Writable<WsState> = writable({
    status: 'open',
    you: fakeYou,
    room,
    players: room.players
  });
  const messages: Writable<WsMsg[]> = writable([]);

  function pushMessage(m: WsMsg) {
    messages.update((arr) => {
      const next = arr.concat(m);
      return next.length > 200 ? next.slice(-200) : next;
    });
  }

  // 즉시 welcome / join 메시지 push (기존 게임 컴포넌트들이 이 흐름을 기대)
  setTimeout(() => {
    pushMessage({
      type: 'welcome',
      you: fakeYou,
      seed,
      room
    });
    pushMessage({
      type: 'join',
      player: room.players[1] // bot
    });
  }, 50);

  return {
    state,
    messages,
    send(msg: WsMsg) {
      // user 메시지에 from 주입 후 echo 처리
      const echo: WsMsg = { ...msg, from: fakeYou };
      pushMessage(echo);
      // bot 응답 schedule
      const reply = strategy.respondTo(msg, { seed, you: fakeYou, bot: fakeBot });
      if (!reply) return;
      const replies = Array.isArray(reply) ? reply : [reply];
      for (const r of replies) {
        const delay = reaction[0] + Math.random() * (reaction[1] - reaction[0]);
        setTimeout(() => {
          pushMessage({ ...r, from: fakeBot });
        }, delay);
      }
    },
    close() {
      // noop
    }
  };
}
