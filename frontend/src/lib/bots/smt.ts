import type { BotStrategy } from '$lib/botWs';
type Sym = 'sun' | 'moon' | 'star';
const SYMS: Sym[] = ['sun', 'moon', 'star'];

export function createSmtBot(): BotStrategy {
  let pending: Sym | null = null;
  return {
    respondTo(msg) {
      if (msg.type === 'smt_commit') {
        pending = SYMS[Math.floor(Math.random() * 3)];
        return { type: 'smt_commit', round: msg.round };
      }
      if (msg.type === 'smt_reveal') {
        const sym = pending ?? SYMS[Math.floor(Math.random() * 3)];
        pending = null;
        return { type: 'smt_reveal', round: msg.round, sym };
      }
      if (msg.type === 'smt_restart') {
        pending = null;
        return { type: 'smt_restart' };
      }
      return null;
    }
  };
}
