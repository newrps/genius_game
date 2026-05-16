import type { BotStrategy } from '$lib/botWs';

// 단순 봇 — dealer는 사용자 클라이언트가 됨 (먼저 입장, joined_at 더 작음)
// 봇은 ip_action만 응답: 30% fold, 50% call, 20% raise+1
export function createIndianPokerBot(): BotStrategy {
  return {
    respondTo(msg, ctx) {
      if (msg.type === 'ip_deal') {
        // dealer broadcast: bot은 받기만
        return null;
      }
      if (msg.type === 'ip_action') {
        // 사용자 액션 후 봇 차례 (단, 봇이 turn일 때만)
        const r = Math.random();
        if (r < 0.3) return { type: 'ip_action', action: 'fold' };
        if (r < 0.85) return { type: 'ip_action', action: 'call', completes_round: true };
        return { type: 'ip_action', action: 'raise', amount: 1 };
      }
      if (msg.type === 'ip_reveal' || msg.type === 'ip_restart') {
        return null;
      }
      return null;
    }
  };
}
