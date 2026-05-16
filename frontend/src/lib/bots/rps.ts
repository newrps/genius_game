import type { BotStrategy } from '$lib/botWs';
type Move = 'rock' | 'paper' | 'scissors';
const MOVES: Move[] = ['rock', 'paper', 'scissors'];

export function createRpsBot(): BotStrategy {
  let myChips = 1;
  let pendingCard: Move | null = null;
  let pendingBets: any = null;
  return {
    respondTo(msg) {
      if (msg.type === 'rpsg_commit') {
        pendingCard = MOVES[Math.floor(Math.random() * 3)];
        // 베팅: 자기 칩 내에서 랜덤 분배
        const total = Math.min(myChips, Math.floor(Math.random() * 3) + 1);
        const bets = { w0: 0, w1: 0, w2: 0, opp: 0 };
        let left = total;
        const keys = Object.keys(bets);
        while (left > 0) {
          const k = keys[Math.floor(Math.random() * keys.length)] as keyof typeof bets;
          bets[k] += 1;
          left -= 1;
        }
        pendingBets = bets;
        return { type: 'rpsg_commit', round: msg.round };
      }
      if (msg.type === 'rpsg_reveal') {
        const card = pendingCard ?? MOVES[Math.floor(Math.random() * 3)];
        const bets = pendingBets ?? { w0: 0, w1: 0, w2: 0, opp: 0 };
        pendingCard = null;
        pendingBets = null;
        return { type: 'rpsg_reveal', round: msg.round, card, bets };
      }
      if (msg.type === 'rpsg_restart') {
        myChips = 1;
        return { type: 'rpsg_restart' };
      }
      return null;
    }
  };
}
