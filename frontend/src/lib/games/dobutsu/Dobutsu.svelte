<script lang="ts" context="module">
  // 동물장기(Dobutsu Shogi) — 3×4 보드, 4종 말
  // 말: L=사자, G=기린, E=코끼리, C=병아리, H=닭(승급된 병아리)
  // 좌표: row 0~3 (위→아래), col 0~2 (왼→오)
  // owner 0 = 아래쪽 진영 (위로 진행), owner 1 = 위쪽 진영 (아래로 진행)
  export type Kind = 'L' | 'G' | 'E' | 'C' | 'H';
  export type Owner = 0 | 1;
  export type Piece = { kind: Kind; owner: Owner };
  export type Cell = Piece | null;
  export type Board = Cell[][]; // 4 × 3
  export type Hand = Kind[]; // 잡은 말은 항상 원형(C로 다시 demoted)

  export const ROWS = 4;
  export const COLS = 3;

  // 진행 방향 기준 (owner 0: 위로 진행 = -row)
  export const MOVES: Record<Kind, [number, number][]> = {
    L: [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]],
    G: [[-1,0],[1,0],[0,-1],[0,1]],
    E: [[-1,-1],[-1,1],[1,-1],[1,1]],
    C: [[-1,0]],
    H: [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,0]] // 대각 후방만 제외
  };

  export function flipDirs(dirs: [number, number][]): [number, number][] {
    return dirs.map(([dr, dc]) => [-dr, dc]);
  }

  export function moveOffsets(p: Piece): [number, number][] {
    const base = MOVES[p.kind];
    return p.owner === 0 ? base : flipDirs(base);
  }

  export function inBounds(r: number, c: number): boolean {
    return r >= 0 && r < ROWS && c >= 0 && c < COLS;
  }

  export function legalMoves(board: Board, r: number, c: number): [number, number][] {
    const p = board[r][c];
    if (!p) return [];
    const out: [number, number][] = [];
    for (const [dr, dc] of moveOffsets(p)) {
      const nr = r + dr;
      const nc = c + dc;
      if (!inBounds(nr, nc)) continue;
      const dst = board[nr][nc];
      if (dst && dst.owner === p.owner) continue;
      out.push([nr, nc]);
    }
    return out;
  }

  export function dropTargets(board: Board): [number, number][] {
    const out: [number, number][] = [];
    for (let r = 0; r < ROWS; r++)
      for (let c = 0; c < COLS; c++)
        if (!board[r][c]) out.push([r, c]);
    return out;
  }

  export function findLion(board: Board, owner: Owner): [number, number] | null {
    for (let r = 0; r < ROWS; r++)
      for (let c = 0; c < COLS; c++) {
        const p = board[r][c];
        if (p && p.kind === 'L' && p.owner === owner) return [r, c];
      }
    return null;
  }

  export function isAttacked(board: Board, r: number, c: number, by: Owner): boolean {
    for (let i = 0; i < ROWS; i++)
      for (let j = 0; j < COLS; j++) {
        const p = board[i][j];
        if (!p || p.owner !== by) continue;
        for (const [dr, dc] of moveOffsets(p)) {
          if (i + dr === r && j + dc === c) return true;
        }
      }
    return false;
  }

  export function initialBoard(): Board {
    const b: Board = Array.from({ length: ROWS }, () => Array<Cell>(COLS).fill(null));
    // owner 1 (위)
    b[0][0] = { kind: 'G', owner: 1 };
    b[0][1] = { kind: 'L', owner: 1 };
    b[0][2] = { kind: 'E', owner: 1 };
    b[1][1] = { kind: 'C', owner: 1 };
    // owner 0 (아래)
    b[3][0] = { kind: 'E', owner: 0 };
    b[3][1] = { kind: 'L', owner: 0 };
    b[3][2] = { kind: 'G', owner: 0 };
    b[2][1] = { kind: 'C', owner: 0 };
    return b;
  }

  export const KIND_NAME: Record<Kind, string> = { L: '왕', G: '장', E: '상', C: '자', H: '닭' };
  // 지니어스 디자인: 한자 라벨 + 이동 방향 점
  export const KIND_LABEL: Record<Kind, string> = { L: '王', G: '將', E: '相', C: '子', H: '닭' };
  // 지원 이동 8방향 표시 (player 0 기준 — UI에서 player 1은 회전)
  // dr,dc: -1=위/왼, 0=같음, +1=아래/오른
  export const DIRS_8: [number, number][] = [
    [-1, -1], [-1, 0], [-1, 1],
    [0, -1],            [0, 1],
    [1, -1],  [1, 0],  [1, 1]
  ];
  export function hasDir(kind: Kind, dr: number, dc: number): boolean {
    return MOVES[kind].some(([r, c]) => r === dr && c === dc);
  }
</script>

<script lang="ts">
  import { onDestroy } from 'svelte';
  import type { GameWs, Player, WsMsg } from '$lib/ws';
  import { sndClick, sndDeclare, sndCorrect, sndWrong, sndBonus, sndEnd } from '$lib/sound';

  export let ws: GameWs;
  export let you: string;
  export let players: Player[];
  export const capacity: number = 2;

  let board: Board = initialBoard();
  let hands: [Hand, Hand] = [[], []];
  let turn: Owner = 0;
  let winner: Owner | null = null;
  let winReason: string = '';
  // 내 진영: 첫 입장자 = 0, 두 번째 = 1
  $: myOwner = (() => {
    const sorted = [...players].sort((a, b) => (a.joined_at ?? 0) - (b.joined_at ?? 0));
    const idx = sorted.findIndex((p) => p.id === you);
    return (idx === 0 ? 0 : 1) as Owner;
  })();
  $: ready = players.length >= 2;

  let selected: { type: 'board' | 'hand'; r?: number; c?: number; kind?: Kind } | null = null;
  $: highlights = (() => {
    if (!selected) return new Set<string>();
    if (selected.type === 'board' && selected.r !== undefined && selected.c !== undefined) {
      const moves = legalMoves(board, selected.r, selected.c);
      return new Set(moves.map(([r, c]) => `${r},${c}`));
    }
    if (selected.type === 'hand') {
      const moves = dropTargets(board);
      return new Set(moves.map(([r, c]) => `${r},${c}`));
    }
    return new Set<string>();
  })();

  let toast: { text: string; tone: 'good' | 'bad' | 'neutral' } | null = null;
  let toastT: ReturnType<typeof setTimeout> | null = null;
  function showToast(t: string, tone: 'good' | 'bad' | 'neutral') {
    toast = { text: t, tone };
    if (toastT) clearTimeout(toastT);
    toastT = setTimeout(() => (toast = null), 2200);
  }

  function applyMove(fromR: number, fromC: number, toR: number, toC: number, mover: Owner) {
    const piece = board[fromR][fromC];
    if (!piece || piece.owner !== mover) return;
    const target = board[toR][toC];
    const newBoard = board.map((row) => row.slice()) as Board;
    newBoard[fromR][fromC] = null;
    // 승급: 병아리가 상대 진영 끝에 도달하면 닭으로
    let placed: Piece = piece;
    if (piece.kind === 'C') {
      if ((mover === 0 && toR === 0) || (mover === 1 && toR === 3)) {
        placed = { kind: 'H', owner: mover };
      }
    }
    newBoard[toR][toC] = placed;
    if (target) {
      // 잡힌 말은 demote 후 hand로
      const captured: Kind = target.kind === 'H' ? 'C' : target.kind;
      const newHands: [Hand, Hand] = [hands[0].slice() as Hand, hands[1].slice() as Hand];
      newHands[mover].push(captured);
      hands = newHands;
    }
    board = newBoard;
    afterMove(mover, toR, toC, target);
  }

  function applyDrop(kind: Kind, toR: number, toC: number, mover: Owner) {
    if (board[toR][toC]) return;
    const idx = hands[mover].indexOf(kind);
    if (idx < 0) return;
    const newBoard = board.map((row) => row.slice()) as Board;
    newBoard[toR][toC] = { kind, owner: mover };
    const newHands: [Hand, Hand] = [hands[0].slice() as Hand, hands[1].slice() as Hand];
    newHands[mover].splice(idx, 1);
    board = newBoard;
    hands = newHands;
    afterMove(mover, toR, toC, null);
  }

  function afterMove(mover: Owner, _toR: number, _toC: number, captured: Cell) {
    if (captured) sndDeclare(); else sndClick();
    // 사자 잡기 승리
    if (captured && captured.kind === 'L') {
      winner = mover;
      winReason = '사자 잡음!';
      showToast(mover === myOwner ? '🦁 잡았다! 승리!' : '😔 사자 잡혀 패배', mover === myOwner ? 'good' : 'bad');
      setTimeout(() => mover === myOwner ? sndBonus() : sndWrong(), 200);
      setTimeout(() => sndEnd(), 600);
      return;
    }
    // Try 룰: 사자가 상대 진영 끝줄에 도달 + 그 위치에서 공격받지 않으면 승리
    const myLion = findLion(board, mover);
    if (myLion) {
      const tryRow = mover === 0 ? 0 : 3;
      if (myLion[0] === tryRow) {
        const opp: Owner = mover === 0 ? 1 : 0;
        if (!isAttacked(board, myLion[0], myLion[1], opp)) {
          winner = mover;
          winReason = '사자 끝줄 도달 (Try)';
          showToast(mover === myOwner ? '🏁 Try 성공! 승리!' : '😔 상대 Try 성공', mover === myOwner ? 'good' : 'bad');
          setTimeout(() => mover === myOwner ? sndBonus() : sndWrong(), 100);
          setTimeout(() => sndEnd(), 600);
          return;
        }
      }
    }
    turn = mover === 0 ? 1 : 0;
    selected = null;
  }

  function broadcastMove(fromR: number, fromC: number, toR: number, toC: number) {
    // 서버가 'from' 필드를 player id 로 덮어씌우므로 좌표는 from_arr 로 전송
    ws.send({ type: 'd_move', from_arr: [fromR, fromC], to: [toR, toC], turn });
  }
  function broadcastDrop(kind: Kind, toR: number, toC: number) {
    ws.send({ type: 'd_drop', kind, to: [toR, toC], turn });
  }
  function broadcastRestart() {
    ws.send({ type: 'd_restart' });
  }

  function clickCell(r: number, c: number) {
    if (winner !== null) return;
    if (turn !== myOwner) return;
    const cell = board[r][c];
    if (selected) {
      const key = `${r},${c}`;
      if (highlights.has(key)) {
        if (selected.type === 'board' && selected.r !== undefined && selected.c !== undefined) {
          // 이동 (자신만 보냄, 적용은 message echo 방지 위해 직접)
          broadcastMove(selected.r, selected.c, r, c);
          applyMove(selected.r, selected.c, r, c, myOwner);
        } else if (selected.type === 'hand' && selected.kind) {
          broadcastDrop(selected.kind, r, c);
          applyDrop(selected.kind, r, c, myOwner);
        }
        return;
      }
      // 같은 칸 다시 → 선택 해제. 다른 자기 말 → 새로 선택
      selected = null;
    }
    if (cell && cell.owner === myOwner) {
      selected = { type: 'board', r, c };
    }
  }

  function clickHand(kind: Kind) {
    if (winner !== null) return;
    if (turn !== myOwner) return;
    if (!hands[myOwner].includes(kind)) return;
    if (selected?.type === 'hand' && selected.kind === kind) {
      selected = null;
    } else {
      selected = { type: 'hand', kind };
    }
  }

  function restart(fromOpponent = false) {
    board = initialBoard();
    hands = [[], []];
    turn = 0;
    winner = null;
    winReason = '';
    selected = null;
    if (!fromOpponent) broadcastRestart();
  }

  function handleMsg(msg: WsMsg) {
    if (!msg.from || msg.from === you) return;
    if (msg.type === 'd_move') {
      const fa = msg.from_arr;
      const ta = msg.to;
      if (Array.isArray(fa) && Array.isArray(ta)) {
        applyMove(fa[0], fa[1], ta[0], ta[1], msg.turn);
      }
    } else if (msg.type === 'd_drop') {
      const ta = msg.to;
      if (msg.kind && Array.isArray(ta)) {
        applyDrop(msg.kind, ta[0], ta[1], msg.turn);
      }
    } else if (msg.type === 'd_restart') {
      restart(true);
      showToast('상대가 재시작', 'neutral');
    }
  }

  const unsub = ws.messages.subscribe((arr) => {
    if (arr.length === 0) return;
    const last = arr[arr.length - 1];
    handleMsg(last);
  });
  onDestroy(() => {
    unsub();
    if (toastT) clearTimeout(toastT);
  });

  // 표시용: 내 시점에 맞춰 보드 회전
  $: rowOrder = myOwner === 0 ? [0, 1, 2, 3] : [3, 2, 1, 0];
  $: colOrder = myOwner === 0 ? [0, 1, 2] : [2, 1, 0];
  $: oppOwner = (myOwner === 0 ? 1 : 0) as Owner;
  $: myHand = hands[myOwner];
  $: oppHand = hands[oppOwner];
</script>

<div class="dobutsu">
  {#if !ready}
    <div class="waiting">
      <div class="spin">⌛</div>
      <p>상대 입장 대기 중…</p>
    </div>
  {:else}
    <div class="topbar">
      <div class="who">
        <span class="me-label" class:active={turn === myOwner && winner === null}>
          내 차례 {myOwner === 0 ? '🟧' : '🟦'}
        </span>
        <span class="opp-label" class:active={turn !== myOwner && winner === null}>
          상대 차례
        </span>
      </div>
    </div>

    {#if toast}<div class="toast {toast.tone}">{toast.text}</div>{/if}

    <!-- 상대 잡은 말 -->
    <div class="hand opp-hand">
      <span class="lbl">상대 잡음:</span>
      {#each oppHand as k}
        <span class="hand-piece opp" class:p0={oppOwner === 0} class:p1={oppOwner === 1}>{KIND_LABEL[k]}</span>
      {/each}
      {#if oppHand.length === 0}<span class="dash">—</span>{/if}
    </div>

    <div class="board">
      {#each rowOrder as r}
        {#each colOrder as c}
          {@const cell = board[r][c]}
          {@const sel = selected?.type === 'board' && selected.r === r && selected.c === c}
          {@const hi = highlights.has(`${r},${c}`)}
          <button
            class="cell"
            class:hi
            class:sel
            class:p0={cell?.owner === 0}
            class:p1={cell?.owner === 1}
            class:mine={cell?.owner === myOwner}
            on:click={() => clickCell(r, c)}
          >
            {#if cell}
              {@const flip = cell.owner !== myOwner}
              <div class="piece-card" class:flip>
                <!-- 8방향 점 (해당 piece 가 갈 수 있는 방향만 채워짐) -->
                {#each DIRS_8 as [dr, dc]}
                  {@const active = hasDir(cell.kind, dr, dc)}
                  <span
                    class="dot"
                    class:active
                    style={`top: ${dr === -1 ? '4%' : dr === 0 ? '46%' : '88%'}; left: ${dc === -1 ? '4%' : dc === 0 ? '46%' : '88%'};`}
                  ></span>
                {/each}
                <span class="label">{KIND_LABEL[cell.kind]}</span>
              </div>
            {/if}
          </button>
        {/each}
      {/each}
    </div>

    <!-- 내 잡은 말 -->
    <div class="hand my-hand">
      <span class="lbl">내 잡음:</span>
      {#each myHand as k, i}
        {@const sel = selected?.type === 'hand' && selected.kind === k}
        <button
          class="hand-piece mine"
          class:sel
          class:p0={myOwner === 0}
          class:p1={myOwner === 1}
          on:click={() => clickHand(k)}
          disabled={turn !== myOwner || winner !== null}
        >
          {KIND_LABEL[k]}
        </button>
      {/each}
      {#if myHand.length === 0}<span class="dash">—</span>{/if}
    </div>

    {#if winner !== null}
      <div class="result">
        <h3>
          {winner === myOwner ? '🏆 승리!' : '😔 패배'}
        </h3>
        <p>{winReason}</p>
        <button class="primary" on:click={() => restart()}>다시 하기</button>
      </div>
    {/if}

    <details class="rules">
      <summary>룰</summary>
      <ul>
        <li>3×4 보드, 각자 4말 — 카드 가장자리 점(●)이 이동 가능 방향</li>
        <li><strong>王(왕)</strong>: 8방향 (사자 역할) · <strong>將(장)</strong>: 상하좌우 · <strong>相(상)</strong>: 대각 4방향 · <strong>子(자)</strong>: 앞으로 1칸</li>
        <li>잡은 말은 내 말로 다시 둘 수 있음 (잡은 말 클릭 → 빈 칸 클릭)</li>
        <li>子가 상대 끝줄 도달 시 <strong>닭</strong>으로 승급 (8방향 중 대각 후방 X)</li>
        <li><strong>승리 1</strong>: 상대 王 잡음</li>
        <li><strong>승리 2</strong>: 내 王이 상대 끝줄 도달 (그 자리에서 공격받지 않을 때)</li>
      </ul>
    </details>
  {/if}
</div>

<style>
  .dobutsu { max-width: 480px; margin: 0 auto; }
  .waiting { text-align: center; padding: 60px 20px; background: rgba(255,255,255,0.04); border-radius: 14px; }
  .waiting .spin { font-size: 36px; animation: spin 2s linear infinite; }
  @keyframes spin { from { transform: rotate(0); } to { transform: rotate(360deg); } }

  .topbar {
    padding: 10px 14px;
    background: rgba(255,255,255,0.04);
    border-radius: 10px;
    margin-bottom: 12px;
    text-align: center;
  }
  .who { display: flex; justify-content: center; gap: 14px; font-size: 13px; }
  .me-label, .opp-label { color: #8895a3; padding: 4px 10px; border-radius: 6px; }
  .me-label.active { background: rgba(102,179,255,0.2); color: #9bc8ff; font-weight: 700; }
  .opp-label.active { background: rgba(255,209,102,0.2); color: #ffd166; font-weight: 700; }

  .toast {
    position: fixed; top: 80px; left: 50%;
    transform: translateX(-50%);
    padding: 10px 20px; border-radius: 10px;
    font-weight: 700; z-index: 50;
  }
  .toast.good { background: rgba(62,207,142,0.95); color: #0a0d11; }
  .toast.bad { background: rgba(232,69,69,0.95); color: #fff; }
  .toast.neutral { background: rgba(255,209,102,0.95); color: #0a0d11; }

  .hand {
    background: rgba(255,255,255,0.03);
    border-radius: 10px;
    padding: 8px 12px;
    margin-bottom: 8px;
    display: flex; gap: 6px; flex-wrap: wrap; align-items: center;
    min-height: 44px;
  }
  .hand.my-hand { margin-top: 8px; }
  .hand .lbl { font-size: 11px; color: #8895a3; margin-right: 4px; }
  .hand .dash { color: #4a525d; }
  .hand-piece {
    border-radius: 6px;
    padding: 4px 10px;
    font-size: 20px;
    font-weight: 900;
    cursor: default;
    font-family: 'Noto Serif KR', 'Apple SD Gothic Neo', serif;
    min-width: 32px;
    text-align: center;
    border: 3px solid;
  }
  .hand-piece.p0 {
    background: #fff5e8;
    border-color: #d11717;
    color: #d11717;
  }
  .hand-piece.p1 {
    background: #e8f0fa;
    border-color: #1e60c4;
    color: #1e60c4;
  }
  .hand-piece:disabled { cursor: default; opacity: 0.7; }
  .hand-piece.opp { transform: rotate(180deg); }
  .hand-piece.sel {
    box-shadow: 0 0 0 3px rgba(255,138,0,0.5);
    outline: 2px solid #ff8a00;
  }

  .board {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 4px;
    background: #6b4226;
    padding: 6px;
    border-radius: 10px;
    aspect-ratio: 3 / 4;
    margin-bottom: 8px;
  }
  .cell {
    background: #d9b88a;
    border: 2px solid transparent;
    border-radius: 4px;
    padding: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: background 0.1s, border-color 0.1s;
  }
  .cell:hover { background: #e7c89c; }
  .cell.sel { border-color: #ff8a00; box-shadow: inset 0 0 0 2px rgba(255,138,0,0.3); }
  .cell.hi { background: #c8e6a0; }
  .cell.hi:hover { background: #b3d989; }
  .piece-card {
    position: relative;
    width: 86%;
    height: 86%;
    background: #f6ecd1;
    border-radius: 6px;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 1px 3px rgba(0,0,0,0.3);
    transition: transform 0.15s;
  }
  .piece-card.flip { transform: rotate(180deg); }
  .piece-card .label {
    font-size: 28px;
    font-weight: 900;
    font-family: 'Noto Serif KR', 'Apple SD Gothic Neo', serif;
    line-height: 1;
  }
  .piece-card .dot {
    position: absolute;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: transparent;
    transform: translate(-50%, -50%);
  }
  /* P0 = 빨간 진영 (장기 楚 풍) */
  .cell.p0 .piece-card {
    background: #fff5e8;
    border: 3px solid #d11717;
  }
  .cell.p0 .piece-card .label { color: #d11717; }
  .cell.p0 .piece-card .dot.active { background: #d11717; }

  /* P1 = 파란 진영 (장기 漢 풍) */
  .cell.p1 .piece-card {
    background: #e8f0fa;
    border: 3px solid #1e60c4;
  }
  .cell.p1 .piece-card .label { color: #1e60c4; }
  .cell.p1 .piece-card .dot.active { background: #1e60c4; }

  .result {
    text-align: center; padding: 20px;
    background: rgba(255,255,255,0.05); border-radius: 12px;
    margin-top: 10px;
  }
  .result h3 { margin: 0 0 6px; font-size: 22px; }
  .result p { margin: 0 0 12px; color: #c0c8d2; }
  .primary { background: #66b3ff; color: #0a0d11; border: none; padding: 10px 24px; border-radius: 10px; font-weight: 700; cursor: pointer; }

  .rules {
    background: rgba(255,255,255,0.03);
    border-radius: 10px;
    padding: 10px 14px;
    margin-top: 12px;
    font-size: 12px; color: #c0c8d2;
  }
  .rules summary { cursor: pointer; color: #8895a3; }
  .rules ul { margin: 8px 0 0 18px; padding: 0; }

  @media (max-width: 480px) {
    .piece-card .label { font-size: 22px; }
    .piece-card .dot { width: 5px; height: 5px; }
  }
</style>
