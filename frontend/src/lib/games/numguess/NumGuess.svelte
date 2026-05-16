<script lang="ts">
  // 같은 숫자 찾기 — 2P. 각자 1~10 중 비밀 숫자 3개 선택. 차례로 상대 숫자 추측.
  // 적중 +1, 오답 0. 한쪽이 3개 다 맞추거나 양쪽 N턴 후 점수 큰 쪽 승.
  import { onDestroy } from 'svelte';
  import type { GameWs, Player, WsMsg } from '$lib/ws';
  import { sndClick, sndCorrect, sndWrong, sndDeclare, sndBonus, sndEnd } from '$lib/sound';

  export let ws: GameWs;
  export let you: string;
  export let players: Player[];
  export const capacity: number = 2;

  const PICK_COUNT = 3;
  const RANGE = 10;

  type Phase = 'wait' | 'pick' | 'guess' | 'done';

  let phase: Phase = 'wait';
  let mySecret: number[] = []; // 내 비밀 숫자
  let myReady = false;
  let oppReady = false;
  let myHits = 0; // 상대가 나에게 맞춘 횟수
  let oppHits = 0; // 내가 상대에게 맞춘 횟수
  let myGuessHistory: { num: number; hit: boolean }[] = []; // 내가 시도한 추측
  let oppGuessHistory: { num: number; hit: boolean }[] = []; // 상대가 한 추측 (내 번호 노출)
  let turn: 'me' | 'opp' = 'me';
  let guessSel = 0;
  let toast: { text: string; tone: 'good' | 'bad' | 'neutral' } | null = null;
  let toastT: ReturnType<typeof setTimeout> | null = null;
  let winner: 'me' | 'opp' | null = null;

  $: ready = players.length >= 2;
  $: opp = players.find((p) => p.id !== you);
  $: oppName = opp?.name ?? '상대';
  // joined_at 기준 첫 입장자가 P0 (선공)
  $: amFirst = (() => {
    const sorted = [...players].sort((a, b) => (a.joined_at ?? 0) - (b.joined_at ?? 0));
    return sorted.length > 0 && sorted[0].id === you;
  })();

  $: if (ready && phase === 'wait') {
    phase = 'pick';
    mySecret = [];
    showToast(`${RANGE} 중에서 비밀 숫자 ${PICK_COUNT}개 선택`, 'neutral');
  }

  function showToast(text: string, tone: 'good' | 'bad' | 'neutral') {
    toast = { text, tone };
    if (toastT) clearTimeout(toastT);
    toastT = setTimeout(() => (toast = null), 1800);
  }

  function toggleSecret(n: number) {
    if (phase !== 'pick' || myReady) return;
    sndClick();
    if (mySecret.includes(n)) mySecret = mySecret.filter((x) => x !== n);
    else if (mySecret.length < PICK_COUNT) mySecret = [...mySecret, n];
  }

  function commitSecrets() {
    if (mySecret.length !== PICK_COUNT) return;
    myReady = true;
    sndDeclare();
    ws.send({ type: 'ng_ready' });
    if (oppReady) startGuess();
  }

  function startGuess() {
    phase = 'guess';
    turn = amFirst ? 'me' : 'opp';
    showToast(turn === 'me' ? '내가 먼저' : '상대가 먼저', 'neutral');
  }

  function makeGuess(n: number) {
    if (phase !== 'guess' || turn !== 'me') return;
    // 이미 시도한 숫자 차단
    if (myGuessHistory.find((g) => g.num === n)) return;
    sndClick();
    ws.send({ type: 'ng_guess', num: n });
    guessSel = 0;
  }

  function applyOppGuess(n: number) {
    const hit = mySecret.includes(n);
    if (hit) myHits += 1;
    oppGuessHistory = [...oppGuessHistory, { num: n, hit }];
    showToast(hit ? `상대 ${n} 적중!` : `상대 ${n} 빗나감`, hit ? 'bad' : 'neutral');
    if (hit) sndWrong(); else sndDeclare();
    // 결과 broadcast (나만 알지만 정직하게 알려줌)
    ws.send({ type: 'ng_result', num: n, hit });
    if (myHits >= PICK_COUNT) {
      winner = 'opp';
      phase = 'done';
      setTimeout(() => sndEnd(), 200);
      return;
    }
    turn = 'me';
  }

  function applyMyResult(n: number, hit: boolean) {
    if (hit) oppHits += 1;
    myGuessHistory = [...myGuessHistory, { num: n, hit }];
    showToast(hit ? `${n} 적중! +1` : `${n} 빗나감`, hit ? 'good' : 'neutral');
    if (hit) sndCorrect(); else sndDeclare();
    if (oppHits >= PICK_COUNT) {
      winner = 'me';
      phase = 'done';
      setTimeout(() => sndBonus(), 100);
      setTimeout(() => sndEnd(), 600);
      return;
    }
    turn = 'opp';
  }

  function handleMsg(msg: WsMsg) {
    if (!msg.from || msg.from === you) return;
    if (msg.type === 'ng_ready') {
      oppReady = true;
      if (myReady) startGuess();
    } else if (msg.type === 'ng_guess') {
      // 상대가 나에게 추측
      applyOppGuess(msg.num);
    } else if (msg.type === 'ng_result') {
      // 내 추측에 대한 상대 응답
      applyMyResult(msg.num, msg.hit);
    } else if (msg.type === 'ng_restart') {
      restart(true);
    }
  }

  const unsub = ws.messages.subscribe((arr) => {
    if (arr.length === 0) return;
    handleMsg(arr[arr.length - 1]);
  });
  onDestroy(() => {
    unsub();
    if (toastT) clearTimeout(toastT);
  });

  function restart(fromOpp = false) {
    mySecret = [];
    myReady = false;
    oppReady = false;
    myHits = 0;
    oppHits = 0;
    myGuessHistory = [];
    oppGuessHistory = [];
    winner = null;
    phase = ready ? 'pick' : 'wait';
    if (!fromOpp) ws.send({ type: 'ng_restart' });
  }

  $: tried = new Set(myGuessHistory.map((g) => g.num));
</script>

<div class="ng">
  {#if !ready}
    <div class="waiting"><div class="spin">🔢</div><p>상대 입장 대기…</p></div>
  {:else if phase === 'pick'}
    <div class="pick-area">
      <h3>비밀 숫자 {mySecret.length}/{PICK_COUNT} 선택</h3>
      <p class="hint">상대가 못 맞히게 잘 골라보세요. 1~{RANGE} 중 {PICK_COUNT}개.</p>
      <div class="grid">
        {#each Array(RANGE) as _, i}
          {@const n = i + 1}
          <button
            class="num-btn"
            class:sel={mySecret.includes(n)}
            on:click={() => toggleSecret(n)}
            disabled={myReady}
          >{n}</button>
        {/each}
      </div>
      <div class="actions">
        <button
          class="primary"
          on:click={commitSecrets}
          disabled={mySecret.length !== PICK_COUNT || myReady}
        >
          {myReady ? (oppReady ? '시작…' : '상대 대기 중') : '확정'}
        </button>
      </div>
      {#if oppReady && !myReady}<p class="hint">상대 준비 완료 — 나도 빨리 골라!</p>{/if}
    </div>
  {:else}
    <div class="topbar">
      <div class="side me" class:active={turn === 'me' && phase === 'guess'}>
        <div class="lbl">나 (적중 {oppHits}/{PICK_COUNT})</div>
        <div class="secrets">
          {#each mySecret as s}<span class="chip mine">{s}</span>{/each}
        </div>
      </div>
      <div class="middle">
        {#if phase === 'guess'}
          <div class="phase">{turn === 'me' ? '🎯 내 차례' : '⏳ 상대 차례'}</div>
        {:else}
          <div class="phase">결과</div>
        {/if}
      </div>
      <div class="side opp" class:active={turn === 'opp' && phase === 'guess'}>
        <div class="lbl">{oppName} (적중 {myHits}/{PICK_COUNT})</div>
        <div class="secrets">
          {#each Array(PICK_COUNT) as _, i}
            <span class="chip opp">?</span>
          {/each}
        </div>
      </div>
    </div>

    {#if toast}<div class="toast {toast.tone}">{toast.text}</div>{/if}

    {#if phase === 'guess'}
      <div class="guess-area">
        <h4>상대 숫자 추측 (1~{RANGE})</h4>
        <div class="grid">
          {#each Array(RANGE) as _, i}
            {@const n = i + 1}
            {@const t = tried.has(n)}
            {@const found = myGuessHistory.find((g) => g.num === n)}
            <button
              class="num-btn"
              class:tried={t}
              class:hit={found?.hit}
              class:miss={t && !found?.hit}
              on:click={() => makeGuess(n)}
              disabled={t || turn !== 'me'}
            >
              {n}
              {#if found?.hit}<span class="dot ok">●</span>
              {:else if t}<span class="dot no">×</span>{/if}
            </button>
          {/each}
        </div>
      </div>

      <div class="logs">
        <div class="log">
          <h5>내 추측</h5>
          {#each myGuessHistory as g}
            <span class="log-chip" class:hit={g.hit}>{g.num} {g.hit ? '✓' : '×'}</span>
          {/each}
        </div>
        <div class="log">
          <h5>{oppName} 추측</h5>
          {#each oppGuessHistory as g}
            <span class="log-chip" class:hit={g.hit}>{g.num} {g.hit ? '✓' : '×'}</span>
          {/each}
        </div>
      </div>
    {/if}

    {#if phase === 'done'}
      <div class="result">
        <h3>{winner === 'me' ? '🏆 승리!' : '😔 패배'}</h3>
        <p>나 적중 {oppHits} : {myHits} {oppName}</p>
        <button class="primary" on:click={() => restart()}>다시</button>
      </div>
    {/if}

    <details class="rules">
      <summary>룰</summary>
      <ul>
        <li>각자 1~{RANGE} 중 비밀 숫자 {PICK_COUNT}개 선택</li>
        <li>차례로 상대 숫자 추측 — 적중하면 +1점</li>
        <li>먼저 {PICK_COUNT}개 다 맞춘 쪽이 승</li>
        <li>같은 숫자는 다시 추측 불가</li>
      </ul>
    </details>
  {/if}
</div>

<style>
  .ng { max-width: 600px; margin: 0 auto; }
  .waiting { text-align: center; padding: 60px 20px; background: rgba(255,255,255,0.04); border-radius: 14px; }
  .waiting .spin { font-size: 36px; }
  .pick-area, .guess-area { background: rgba(255,255,255,0.04); border-radius: 12px; padding: 16px; margin-bottom: 14px; }
  .pick-area h3, .guess-area h4 { margin: 0 0 6px; }
  .hint { color: #8895a3; font-size: 12px; }
  .grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; margin: 10px 0; }
  .num-btn {
    aspect-ratio: 1 / 1; background: rgba(255,255,255,0.08); border: 2px solid transparent;
    color: #e8edf3; border-radius: 10px; font-size: 20px; font-weight: 800; cursor: pointer;
    position: relative;
  }
  .num-btn:not(:disabled):hover { background: rgba(255,255,255,0.14); }
  .num-btn.sel { background: #ffd166; color: #0a0d11; border-color: #ffd166; }
  .num-btn.tried { opacity: 0.5; cursor: not-allowed; }
  .num-btn.hit { background: rgba(62,207,142,0.3); border-color: #3ecf8e; }
  .num-btn.miss { background: rgba(232,69,69,0.2); border-color: rgba(232,69,69,0.5); }
  .num-btn .dot { position: absolute; top: 2px; right: 4px; font-size: 11px; }
  .num-btn .dot.ok { color: #3ecf8e; }
  .num-btn .dot.no { color: #ff6b6b; }
  .actions { text-align: center; }
  .primary { background: #ffd166; color: #0a0d11; border: none; border-radius: 10px; padding: 10px 24px; font-weight: 700; cursor: pointer; }
  .primary:disabled { opacity: 0.4; cursor: not-allowed; }
  .topbar {
    display: grid; grid-template-columns: 1fr auto 1fr; gap: 12px;
    padding: 14px; background: rgba(255,255,255,0.04); border-radius: 12px; margin-bottom: 14px; align-items: center;
  }
  .side { padding: 8px 12px; border: 2px solid transparent; border-radius: 10px; transition: border-color 0.15s, background 0.15s; }
  .side.me { text-align: left; }
  .side.opp { text-align: right; }
  .side.active { border-color: #ffd166; background: rgba(255,209,102,0.1); }
  .side .lbl { font-size: 11px; color: #8895a3; margin-bottom: 4px; }
  .secrets { display: flex; gap: 4px; flex-wrap: wrap; }
  .side.opp .secrets { justify-content: flex-end; }
  .chip {
    display: inline-flex; align-items: center; justify-content: center;
    width: 28px; height: 28px; border-radius: 6px; font-weight: 800; font-size: 14px;
  }
  .chip.mine { background: #ffd166; color: #0a0d11; }
  .chip.opp { background: rgba(255,255,255,0.08); color: #6c7886; }
  .middle { text-align: center; }
  .phase { font-size: 14px; font-weight: 700; }
  .toast { position: fixed; top: 80px; left: 50%; transform: translateX(-50%); padding: 10px 22px; border-radius: 10px; font-weight: 700; z-index: 50; }
  .toast.good { background: rgba(62,207,142,0.95); color: #0a0d11; }
  .toast.bad { background: rgba(232,69,69,0.95); color: #fff; }
  .toast.neutral { background: rgba(255,209,102,0.95); color: #0a0d11; }
  .logs { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 12px; }
  .log { background: rgba(255,255,255,0.03); border-radius: 8px; padding: 8px 10px; }
  .log h5 { margin: 0 0 6px; font-size: 11px; color: #8895a3; }
  .log-chip {
    display: inline-block; padding: 2px 7px; border-radius: 6px; font-size: 12px; font-weight: 700;
    background: rgba(232,69,69,0.18); color: #ff8e8e; margin: 2px;
  }
  .log-chip.hit { background: rgba(62,207,142,0.18); color: #6ee5a5; }
  .result { text-align: center; padding: 18px; background: rgba(255,255,255,0.05); border-radius: 14px; margin-top: 10px; }
  .result h3 { margin: 0 0 6px; }
  .rules { background: rgba(255,255,255,0.03); border-radius: 10px; padding: 10px 14px; margin-top: 12px; font-size: 12px; color: #c0c8d2; }
  .rules summary { cursor: pointer; color: #8895a3; }
  .rules ul { margin: 8px 0 0 18px; padding: 0; }
</style>
