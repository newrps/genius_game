import type { BotStrategy } from '$lib/botWs';

// 단순 봇 — 무작위 reveal + 무작위 untraded watcher와 무작위 카드 교환
// 봇 손패 / 사용한 watcher 추적
export function createQuattroBot(): BotStrategy {
  let revealedIndices = new Set<number>();
  let tradedWatchers = new Set<number>();
  // 봇은 자기 4장 인덱스 0~3 보유
  const myCardIdxs = [0, 1, 2, 3];
  const NUM_WATCHERS = 6;
  const WATCHER_CARDS = 3;

  return {
    respondTo(msg) {
      if (msg.type === 'q_reveal') {
        // 사용자 reveal 후 봇 차례 — 봇도 reveal + trade
        const unrevealed = myCardIdxs.filter((i) => !revealedIndices.has(i));
        if (unrevealed.length === 0) return null;
        const revealIdx = unrevealed[Math.floor(Math.random() * unrevealed.length)];
        revealedIndices.add(revealIdx);
        // trade: 비공개 카드 중 하나 + 미교환 watcher 중 하나
        const stillUnrev = myCardIdxs.filter((i) => !revealedIndices.has(i));
        const giveIdx = stillUnrev.length > 0 ? stillUnrev[Math.floor(Math.random() * stillUnrev.length)] : revealIdx;
        const untraded: number[] = [];
        for (let w = 0; w < NUM_WATCHERS; w++) {
          if (!tradedWatchers.has(w)) untraded.push(w);
        }
        if (untraded.length === 0) return [{ type: 'q_reveal', idx: revealIdx }];
        const wIdx = untraded[Math.floor(Math.random() * untraded.length)];
        tradedWatchers.add(wIdx);
        const wCardIdx = Math.floor(Math.random() * WATCHER_CARDS);
        return [
          { type: 'q_reveal', idx: revealIdx },
          { type: 'q_trade', wIdx, watcherCardIdx: wCardIdx, handIdx: giveIdx }
        ];
      }
      if (msg.type === 'q_trade') {
        return null; // 처리 끝났음
      }
      if (msg.type === 'q_restart') {
        revealedIndices.clear();
        tradedWatchers.clear();
        return { type: 'q_restart' };
      }
      return null;
    }
  };
}
