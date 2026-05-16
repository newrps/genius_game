import type { BotStrategy } from '$lib/botWs';

export function createBlackWhiteBot(difficulty: 'easy' | 'medium' | 'hard' = 'medium'): BotStrategy {
  let remaining = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  let pendingTile: number | null = null;

  function pickTile(userPattern?: number): number {
    if (remaining.length === 0) return 0;
    if (difficulty === 'hard') {
      // 사용자 패턴 추정 어려우니 단순: 자기 평균에 가까운 카드
      const avg = remaining.reduce((s, x) => s + x, 0) / remaining.length;
      const sorted = [...remaining].sort((a, b) => Math.abs(a - avg) - Math.abs(b - avg));
      return sorted[Math.floor(Math.random() * Math.min(3, sorted.length))];
    }
    if (difficulty === 'medium') {
      // 가끔 큰 거, 가끔 작은 거 — 50:50
      if (Math.random() < 0.5) {
        return remaining[Math.floor(Math.random() * remaining.length)];
      }
      const sorted = [...remaining].sort((a, b) => b - a);
      return sorted[Math.floor(Math.random() * Math.min(3, sorted.length))];
    }
    // easy: 무작위
    return remaining[Math.floor(Math.random() * remaining.length)];
  }

  return {
    respondTo(msg) {
      if (msg.type === 'bw_commit') {
        // 봇도 commit (자기 카드 picking)
        pendingTile = pickTile();
        return { type: 'bw_commit', round: msg.round };
      }
      if (msg.type === 'bw_reveal') {
        // 사용자 카드 봤음. 봇은 이미 골랐던 pendingTile을 reveal
        const tile = pendingTile ?? pickTile();
        // remaining에서 제거
        remaining = remaining.filter((t) => t !== tile);
        pendingTile = null;
        return { type: 'bw_reveal', round: msg.round, tile };
      }
      if (msg.type === 'bw_restart') {
        remaining = [0, 1, 2, 3, 4, 5, 6, 7, 8];
        pendingTile = null;
        return { type: 'bw_restart' };
      }
      return null;
    }
  };
}
