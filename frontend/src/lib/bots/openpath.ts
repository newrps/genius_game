import type { BotStrategy } from '$lib/botWs';

const SIZE = 5;

function neighbors(r: number, c: number): [number, number][] {
  const out: [number, number][] = [];
  if (r > 0) out.push([r - 1, c]);
  if (r < SIZE - 1) out.push([r + 1, c]);
  if (c > 0) out.push([r, c - 1]);
  if (c < SIZE - 1) out.push([r, c + 1]);
  return out;
}

// 봇은 우하단(4,4)에서 시작. 사용자는 (0,0).
export function createOpenpathBot(): BotStrategy {
  let myPos: [number, number] = [SIZE - 1, SIZE - 1];
  let visited = new Set<string>([`0,0`, `${SIZE - 1},${SIZE - 1}`]);

  function reset() {
    myPos = [SIZE - 1, SIZE - 1];
    visited = new Set<string>([`0,0`, `${SIZE - 1},${SIZE - 1}`]);
  }

  function botStep(): { type: 'op_move'; to: [number, number] } | { type: 'op_pass' } {
    const candidates = neighbors(myPos[0], myPos[1]).filter(
      ([r, c]) => !visited.has(`${r},${c}`)
    );
    if (candidates.length === 0) return { type: 'op_pass' };
    const [r, c] = candidates[Math.floor(Math.random() * candidates.length)];
    visited.add(`${r},${c}`);
    myPos = [r, c];
    return { type: 'op_move', to: [r, c] };
  }

  return {
    respondTo(msg) {
      if (msg.type === 'op_move' && Array.isArray(msg.to)) {
        // 사용자 이동 칸 visited 처리
        visited.add(`${msg.to[0]},${msg.to[1]}`);
        return botStep();
      }
      if (msg.type === 'op_pass') {
        // 사용자 패스 — 봇도 가능하면 이동, 아니면 패스
        return botStep();
      }
      if (msg.type === 'op_restart') {
        reset();
        return { type: 'op_restart', seed: msg.seed };
      }
      return null;
    }
  };
}
