import type { BotStrategy } from '$lib/botWs';

const PICK_COUNT = 3;
const RANGE = 10;

export function createNumGuessBot(): BotStrategy {
  let mySecret: number[] = [];
  let myGuessed = new Set<number>();
  let theirGuessed = new Set<number>();
  let scheduled = false;

  function pickSecrets(): number[] {
    const all = Array.from({ length: RANGE }, (_, i) => i + 1);
    for (let i = all.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [all[i], all[j]] = [all[j], all[i]];
    }
    return all.slice(0, PICK_COUNT);
  }

  function pickGuess(): number {
    const remaining: number[] = [];
    for (let n = 1; n <= RANGE; n++) {
      if (!myGuessed.has(n)) remaining.push(n);
    }
    return remaining[Math.floor(Math.random() * remaining.length)] ?? 1;
  }

  return {
    respondTo(msg) {
      if (msg.type === 'ng_ready') {
        // 봇이 같이 준비
        mySecret = pickSecrets();
        return { type: 'ng_ready' };
      }
      if (msg.type === 'ng_guess') {
        // 사용자가 봇 카드를 추측. 봇은 이를 보고 결과 알려줘야 함.
        const hit = mySecret.includes(msg.num);
        theirGuessed.add(msg.num);
        // 결과 응답 + 봇 자기 차례에 추측
        const replies: any[] = [{ type: 'ng_result', num: msg.num, hit }];
        // 다음 봇 추측 (사용자 응답을 기다리지 않고 바로 — 게임이 그렇게 되어 있음)
        const guess = pickGuess();
        myGuessed.add(guess);
        replies.push({ type: 'ng_guess', num: guess });
        return replies;
      }
      if (msg.type === 'ng_result') {
        // 봇이 보낸 추측에 대한 사용자 응답 (적중 여부) — 봇이 받음. 따로 할 일 없음.
        return null;
      }
      if (msg.type === 'ng_restart') {
        mySecret = [];
        myGuessed.clear();
        theirGuessed.clear();
        return { type: 'ng_restart' };
      }
      return null;
    }
  };
}
