<script lang="ts">
  // 장기말 (간소화 — 5×5 비공개 점수판 위 2P 이동 게임)
  // - 각 셀에 1~5 중 비공개 점수
  // - 2P가 모서리에서 시작, 각자 차례로 1칸씩 이동(상하좌우)
  // - 자기/상대 visited 셀 재방문 금지
  // - 셀에 진입하면 점수 공개+합산
  // - 더 이상 움직일 수 없으면 패스. 두 플레이어 다 패스 → 종료
  // - 합계 높은 쪽 승, 같으면 무승부
  import { onDestroy } from 'svelte';
  import type { GameWs, Player, WsMsg } from '$lib/ws';
  import { sndClick, sndCorrect, sndWrong, sndBonus, sndEnd } from '$lib/sound';

  export let ws: GameWs;
  export let you: string;
  export let players: Player[];
  export const capacity: number = 2;

  const SIZE = 5;
  type Owner = 0 | 1;

  // PRNG (mulberry32) for deterministic board from seed
  function mulberry32(seed: number) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // 보드는 ws.state.room.seed 로 생성 — 양쪽 동일
  let cells: number[][] = [];
  let revealed: boolean[][] = [];
  let occupier: (Owner | null)[][] = []; // 누가 방문했는지
  let positions: [number, number][] = [
    [0, 0],
    [SIZE - 1, SIZE - 1]
  ];
  let scores: [number, number] = [0, 0];
  let turn: Owner = 0;
  let passed: [boolean, boolean] = [false, false];
  let winner: Owner | null = null;
  let winReason = '';

  $: ready = players.length >= 2;
  $: myOwner = (() => {
    const sorted = [...players].sort((a, b) => (a.joined_at ?? 0) - (b.joined_at ?? 0));
    const idx = sorted.findIndex((p) => p.id === you);
    return (idx === 0 ? 0 : 1) as Owner;
  })();

  // seed 가져오기 (initial setup)
  let initialized = false;
  let seed = 0;
  $: if (!initialized && ready && players.length >= 2) {
    const room = $stateStore?.room;
    seed = room?.seed ?? Date.now();
    initBoard(seed);
    initialized = true;
  }

  function initBoard(s: number) {
    const rand = mulberry32(s);
    cells = Array.from({ length: SIZE }, () =>
      Array.from({ length: SIZE }, () => 1 + Math.floor(rand() * 5))
    );
    revealed = Array.from({ length: SIZE }, () => Array(SIZE).fill(false));
    occupier = Array.from({ length: SIZE }, () => Array(SIZE).fill(null));
    positions = [
      [0, 0],
      [SIZE - 1, SIZE - 1]
    ];
    // 시작 칸도 점수 가산
    revealed[0][0] = true;
    revealed[SIZE - 1][SIZE - 1] = true;
    occupier[0][0] = 0;
    occupier[SIZE - 1][SIZE - 1] = 1;
    scores = [cells[0][0], cells[SIZE - 1][SIZE - 1]];
    turn = 0;
    passed = [false, false];
    winner = null;
    winReason = '';
  }

  // store 접근 (welcome으로부터 seed 가져오기)
  const stateStore = ws.state;
  $: state = $stateStore;

  function neighbors(r: number, c: number): [number, number][] {
    const out: [number, number][] = [];
    if (r > 0) out.push([r - 1, c]);
    if (r < SIZE - 1) out.push([r + 1, c]);
    if (c > 0) out.push([r, c - 1]);
    if (c < SIZE - 1) out.push([r, c + 1]);
    return out;
  }

  function legalForMe(): [number, number][] {
    if (winner !== null || turn !== myOwner) return [];
    const [r, c] = positions[myOwner];
    return neighbors(r, c).filter(([nr, nc]) => occupier[nr][nc] === null);
  }

  function applyMove(mover: Owner, r: number, c: number) {
    if (occupier[r][c] !== null) return;
    const [pr, pc] = positions[mover];
    if (Math.abs(pr - r) + Math.abs(pc - c) !== 1) return;
    const newOcc = occupier.map((row) => row.slice());
    newOcc[r][c] = mover;
    occupier = newOcc;
    const newRev = revealed.map((row) => row.slice());
    newRev[r][c] = true;
    revealed = newRev;
    const newScores = [...scores] as [number, number];
    newScores[mover] += cells[r][c];
    scores = newScores;
    // 점수 칸이 클수록 높은 톤
    if (cells[r][c] >= 4) sndCorrect();
    else sndClick();
    const newPos = [...positions] as [number, number][];
    newPos[mover] = [r, c];
    positions = newPos;
    passed[mover] = false;
    afterMove();
  }

  function applyPass(mover: Owner) {
    const newPassed = [...passed] as [boolean, boolean];
    newPassed[mover] = true;
    passed = newPassed;
    afterMove();
  }

  function afterMove() {
    if (passed[0] && passed[1]) {
      finalize();
      return;
    }
    turn = turn === 0 ? 1 : 0;
    // 만약 새 차례 플레이어 이동 가능한 칸 없으면 자동 패스
    const [r, c] = positions[turn];
    const canMove = neighbors(r, c).some(([nr, nc]) => occupier[nr][nc] === null);
    if (!canMove) {
      // local handles only — let actual player broadcast pass when they realize, OR auto-broadcast if me
      if (turn === myOwner) {
        ws.send({ type: 'op_pass' });
        applyPass(myOwner);
      }
    }
  }

  function finalize() {
    if (scores[0] > scores[1]) winner = 0;
    else if (scores[1] > scores[0]) winner = 1;
    else winner = null;
    setTimeout(() => {
      if (winner === myOwner) sndBonus();
      else if (winner !== null) sndWrong();
      sndEnd();
    }, 200);
    winReason =
      winner === null ? `${scores[0]} : ${scores[1]} 무승부` : `${scores[0]} : ${scores[1]} ${winner === myOwner ? '승리' : '패배'}`;
  }

  function onCellClick(r: number, c: number) {
    if (turn !== myOwner) return;
    if (occupier[r][c] !== null) return;
    const [pr, pc] = positions[myOwner];
    if (Math.abs(pr - r) + Math.abs(pc - c) !== 1) return;
    ws.send({ type: 'op_move', to: [r, c] });
    applyMove(myOwner, r, c);
  }

  function pass() {
    if (turn !== myOwner) return;
    ws.send({ type: 'op_pass' });
    applyPass(myOwner);
  }

  function restart() {
    if (myOwner === 0) {
      // 새 시드로 양쪽 동기화
      const newSeed = Math.floor(Math.random() * 0xffffffff);
      ws.send({ type: 'op_restart', seed: newSeed });
      initBoard(newSeed);
    }
  }

  function handleMsg(msg: WsMsg) {
    if (!msg.from || msg.from === you) return;
    if (msg.type === 'op_move' && Array.isArray(msg.to)) {
      const otherOwner = (myOwner === 0 ? 1 : 0) as Owner;
      applyMove(otherOwner, msg.to[0], msg.to[1]);
    } else if (msg.type === 'op_pass') {
      const otherOwner = (myOwner === 0 ? 1 : 0) as Owner;
      applyPass(otherOwner);
    } else if (msg.type === 'op_restart' && typeof msg.seed === 'number') {
      initBoard(msg.seed);
    }
  }

  const unsub = ws.messages.subscribe((arr) => {
    if (arr.length === 0) return;
    const last = arr[arr.length - 1];
    handleMsg(last);
  });
  onDestroy(() => unsub());

  $: legalSet = new Set(legalForMe().map(([r, c]) => `${r},${c}`));
  $: oppOwner = (myOwner === 0 ? 1 : 0) as Owner;
</script>

<div class="op">
  {#if !ready || !initialized}
    <div class="waiting">
      <div class="spin">⌛</div>
      <p>{ready ? '보드 준비 중…' : '상대 입장 대기 중…'}</p>
    </div>
  {:else}
    <div class="howto">
      <strong>1칸씩 이동(상하좌우)</strong>해서 점수를 먹어요. 칸 점수는 1~5 중 비공개,
      밟으면 공개됩니다. 둘 다 못 가면 종료, <strong>점수 큰 쪽 승</strong>.
    </div>

    <div class="topbar">
      <div class="side me" class:active={turn === myOwner && winner === null}>
        <div class="lbl">나 {myOwner === 0 ? '🟧' : '🟦'}</div>
        <div class="val">{scores[myOwner]}</div>
      </div>
      <div class="middle">
        {#if winner !== null || (passed[0] && passed[1])}
          <div class="phase">결과</div>
        {:else if turn === myOwner}
          <div class="phase me-turn">🎯 내 차례 — 보라색 칸 클릭</div>
        {:else}
          <div class="phase">⏳ 상대 생각 중…</div>
        {/if}
        {#if passed[0] || passed[1]}
          <div class="passed">
            {#if passed[0]}P0 패스{/if}
            {#if passed[1]} P1 패스{/if}
          </div>
        {/if}
      </div>
      <div class="side opp" class:active={turn !== myOwner && winner === null}>
        <div class="lbl">상대 {myOwner === 0 ? '🟦' : '🟧'}</div>
        <div class="val">{scores[oppOwner]}</div>
      </div>
    </div>

    <div class="board">
      {#each cells as row, r}
        {#each row as v, c}
          {@const o = occupier[r][c]}
          {@const here0 = positions[0][0] === r && positions[0][1] === c}
          {@const here1 = positions[1][0] === r && positions[1][1] === c}
          {@const isLegal = legalSet.has(`${r},${c}`)}
          <button
            class="cell"
            class:p0={o === 0}
            class:p1={o === 1}
            class:here-me={(myOwner === 0 ? here0 : here1)}
            class:here-opp={(myOwner === 0 ? here1 : here0)}
            class:legal={isLegal}
            class:revealed={revealed[r][c]}
            on:click={() => onCellClick(r, c)}
            disabled={turn !== myOwner || winner !== null || !isLegal}
            type="button"
          >
            {#if revealed[r][c]}
              <span class="num">{v}</span>
            {:else}
              <span class="hidden">?</span>
            {/if}
            {#if here0}<span class="token t0">🟧</span>{/if}
            {#if here1}<span class="token t1">🟦</span>{/if}
          </button>
        {/each}
      {/each}
    </div>

    <div class="actions">
      {#if turn === myOwner && winner === null && !(passed[0] && passed[1])}
        <button class="pass-btn" on:click={pass}>패스</button>
      {:else if winner === null}
        <div class="prompt">상대 차례</div>
      {/if}
    </div>

    {#if winner !== null || (passed[0] && passed[1])}
      <div class="result">
        <h3>{winner === myOwner ? '🏆 승리' : winner === null ? '🤝 무승부' : '😔 패배'}</h3>
        <p>{winReason}</p>
        {#if myOwner === 0}
          <button class="primary" on:click={restart}>다시 하기</button>
        {:else}
          <p class="hint">상대(P1)가 시작 버튼을 눌러야 다음 게임이 시작됩니다.</p>
        {/if}
      </div>
    {/if}

    <details class="rules">
      <summary>룰</summary>
      <ul>
        <li>5×5 보드의 각 셀에 1~5 중 비공개 점수</li>
        <li>P1은 ↖, P2는 ↘ 모서리에서 시작 (시작 칸 점수도 자동 가산)</li>
        <li>차례로 1칸 상하좌우 이동 — 누구든 이미 방문한 칸은 X</li>
        <li>이동 칸 점수 공개되어 자기 점수에 합산</li>
        <li>둘 다 이동 불가 또는 패스하면 종료. 점수 큰 쪽 승</li>
      </ul>
    </details>
  {/if}
</div>

<style>
  .op { max-width: 540px; margin: 0 auto; }
  .waiting { text-align: center; padding: 60px 20px; background: rgba(255,255,255,0.04); border-radius: 14px; }
  .waiting .spin { font-size: 36px; animation: spin 2s linear infinite; }
  @keyframes spin { from { transform: rotate(0); } to { transform: rotate(360deg); } }

  .howto {
    background: rgba(167,139,250,0.1);
    border: 1px solid rgba(167,139,250,0.3);
    border-radius: 10px;
    padding: 10px 14px;
    margin-bottom: 10px;
    font-size: 13px;
    color: #d8d2ff;
    line-height: 1.5;
  }

  .topbar {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    gap: 12px;
    padding: 12px;
    background: rgba(255,255,255,0.04);
    border-radius: 12px;
    margin-bottom: 12px;
    align-items: center;
  }
  .side {
    padding: 8px 12px;
    border-radius: 10px;
    border: 2px solid transparent;
    background: rgba(255,255,255,0.03);
  }
  .side.me { text-align: left; }
  .side.opp { text-align: right; }
  .side.active { border-color: #a78bfa; background: rgba(167,139,250,0.1); }
  .side .lbl { font-size: 11px; color: #8895a3; }
  .side .val { font-size: 24px; font-weight: 800; color: #ffd166; font-variant-numeric: tabular-nums; }
  .middle { text-align: center; }
  .middle .phase { font-size: 13px; font-weight: 600; color: #c0c8d2; }
  .middle .phase.me-turn { color: #a78bfa; font-size: 14px; }
  .middle .passed { font-size: 11px; color: #ff6b9d; }

  .board {
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    gap: 4px;
    padding: 8px;
    background: rgba(167,139,250,0.08);
    border-radius: 12px;
    aspect-ratio: 1 / 1;
    margin-bottom: 12px;
  }
  .cell {
    background: rgba(255,255,255,0.06);
    border: 2px solid transparent;
    border-radius: 8px;
    padding: 0;
    position: relative;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: background 0.1s, border-color 0.1s;
  }
  .cell:hover:not(:disabled) { background: rgba(255,255,255,0.1); }
  .cell.legal {
    background: rgba(167,139,250,0.35);
    border-color: #a78bfa;
    box-shadow: inset 0 0 0 3px rgba(167,139,250,0.6), 0 0 12px rgba(167,139,250,0.5);
    animation: legal-pulse 1.2s ease-in-out infinite;
    cursor: pointer;
  }
  .cell.legal:hover { background: rgba(167,139,250,0.55); }
  @keyframes legal-pulse {
    0%, 100% { box-shadow: inset 0 0 0 3px rgba(167,139,250,0.6), 0 0 12px rgba(167,139,250,0.5); }
    50% { box-shadow: inset 0 0 0 3px rgba(167,139,250,1), 0 0 18px rgba(167,139,250,0.8); }
  }
  .cell.revealed.p0 { background: rgba(255,138,0,0.18); }
  .cell.revealed.p1 { background: rgba(102,179,255,0.18); }
  .cell:disabled { cursor: not-allowed; }
  .cell .num { font-size: 22px; font-weight: 800; color: #ffd166; }
  .cell .hidden { font-size: 18px; color: #4a525d; font-weight: 700; }
  .cell .token {
    position: absolute;
    bottom: 2px; right: 2px;
    font-size: 16px;
  }

  .actions { text-align: center; margin-bottom: 12px; min-height: 36px; }
  .pass-btn {
    background: rgba(255,255,255,0.08);
    color: #c0c8d2;
    border: 1px solid rgba(255,255,255,0.12);
    border-radius: 8px;
    padding: 8px 18px;
    cursor: pointer;
  }
  .prompt { color: #8895a3; padding: 6px 0; font-size: 13px; }

  .result {
    text-align: center;
    padding: 18px;
    background: rgba(255,255,255,0.05);
    border-radius: 12px;
  }
  .result h3 { margin: 0 0 6px; }
  .result p { margin: 0 0 10px; color: #c0c8d2; }
  .result .hint { color: #8895a3; font-size: 12px; }
  .primary { background: #a78bfa; color: #0a0d11; border: none; padding: 10px 24px; border-radius: 10px; font-weight: 700; cursor: pointer; }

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
    .cell .num { font-size: 18px; }
    .cell .token { font-size: 14px; }
  }
</style>
