<script lang="ts">
  // 해 달 별 (지니어스 룰) — 2P + 봇 배팅자 5명
  // 매 라운드: 양쪽 1장(☀️/🌙/⭐) 비밀 선택, 봇들이 각자 한 명의 패를 예측 베팅
  // 공개 → ☀️>🌙>⭐>☀️ RPS, 라운드 승자 +3, 패자 −3 가넷
  // 봇 예측 적중 → 그 플레이어 −1 가넷 / 빗나감 → +1 가넷
  // 6라운드 후 가넷 많은 쪽 승.
  import { onDestroy } from 'svelte';
  import type { GameWs, Player, WsMsg } from '$lib/ws';
  import { sndClick, sndDeclare, sndCorrect, sndWrong, sndBonus, sndEnd } from '$lib/sound';

  export let ws: GameWs;
  export let you: string;
  export let players: Player[];
  export const capacity: number = 2;

  type Sym = 'sun' | 'moon' | 'star';
  const ICONS: Record<Sym, string> = { sun: '☀️', moon: '🌙', star: '⭐' };
  const NAMES: Record<Sym, string> = { sun: '해', moon: '달', star: '별' };
  const SYMS: Sym[] = ['sun', 'moon', 'star'];

  const ROUNDS = 6;
  const NUM_BOTS = 5;
  const START_GARNETS = 10;
  const ROUND_WIN_REWARD = 3;
  const BET_AMOUNT = 1; // 봇 적중 시 차감 / 빗나감 시 보너스

  type BetTarget = 'me' | 'opp';
  type BotBet = { target: BetTarget; predict: Sym };

  function mulberry32(seed: number) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // 룸 시드 + 라운드 + 봇idx 로 결정적 봇 베팅 (양쪽 클라이언트 동일)
  function botBet(roomSeed: number, round: number, botIdx: number): BotBet {
    let a = ((roomSeed >>> 0) ^ (round * 1009) ^ (botIdx * 7919)) >>> 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    const r1 = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    const r2 = ((Math.imul(t, 0x85ebca6b) ^ ((t >>> 13))) >>> 0) / 4294967296;
    const target: BetTarget = r1 < 0.5 ? 'me' : 'opp';
    const predict: Sym = r2 < 1 / 3 ? 'sun' : r2 < 2 / 3 ? 'moon' : 'star';
    return { target, predict };
  }

  function whoBeats(a: Sym, b: Sym): 'a' | 'b' | 'tie' {
    if (a === b) return 'tie';
    if (
      (a === 'sun' && b === 'moon') ||
      (a === 'moon' && b === 'star') ||
      (a === 'star' && b === 'sun')
    ) return 'a';
    return 'b';
  }

  const stateStore = ws.state;
  $: state = $stateStore;
  $: seed = state?.room?.seed ?? 0;

  let myGarnets = START_GARNETS;
  let oppGarnets = START_GARNETS;
  let mySelection: Sym | null = null;
  let myCommitted = false;
  let oppCommitted = false;
  let myReveal: Sym | null = null;
  let oppReveal: Sym | null = null;
  let round = 1;
  let phase: 'wait' | 'pick' | 'reveal' | 'between' | 'done' = 'wait';
  let lastRound: {
    mine: Sym;
    opp: Sym;
    winner: 'me' | 'opp' | null;
    botBets: BotBet[];
    deltaMe: number;
    deltaOpp: number;
  } | null = null;
  let toast: { text: string; tone: 'good' | 'bad' | 'neutral' } | null = null;
  let toastT: ReturnType<typeof setTimeout> | null = null;

  $: ready = players.length >= 2;
  $: opp = players.find((p) => p.id !== you);
  $: oppName = opp?.name ?? '상대';
  // 양쪽 클라이언트가 동일한 봇 베팅 보도록 시드 기반
  $: currentBots = ready && seed
    ? Array.from({ length: NUM_BOTS }, (_, i) => botBet(seed, round, i))
    : [];

  $: if (ready && phase === 'wait') {
    phase = 'pick';
    showToast('R1 시작', 'neutral');
  }

  function showToast(text: string, tone: 'good' | 'bad' | 'neutral') {
    toast = { text, tone };
    if (toastT) clearTimeout(toastT);
    toastT = setTimeout(() => (toast = null), 1800);
  }

  function selectSym(s: Sym) {
    if (phase !== 'pick' || myCommitted) return;
    mySelection = s;
    sndClick();
  }

  function commitChoice() {
    if (phase !== 'pick' || !mySelection || myCommitted) return;
    myCommitted = true;
    sndDeclare();
    ws.send({ type: 'smt_commit', round });
    if (oppCommitted) revealMine();
  }

  function revealMine() {
    if (mySelection === null || myReveal) return;
    myReveal = mySelection;
    ws.send({ type: 'smt_reveal', round, sym: mySelection });
  }

  function tryResolve() {
    if (!myReveal || !oppReveal) return;
    const m = myReveal;
    const o = oppReveal;
    const r = whoBeats(m, o);
    let winner: 'me' | 'opp' | null = null;
    if (r === 'a') winner = 'me';
    else if (r === 'b') winner = 'opp';

    let deltaMe = 0;
    let deltaOpp = 0;

    // 라운드 RPS 보상
    if (winner === 'me') { deltaMe += ROUND_WIN_REWARD; deltaOpp -= ROUND_WIN_REWARD; }
    else if (winner === 'opp') { deltaMe -= ROUND_WIN_REWARD; deltaOpp += ROUND_WIN_REWARD; }

    // 봇 예측 정산
    const bets = currentBots;
    for (const b of bets) {
      const targetCard = b.target === 'me' ? m : o;
      const correct = b.predict === targetCard;
      if (b.target === 'me') {
        if (correct) deltaMe -= BET_AMOUNT;
        else deltaMe += BET_AMOUNT;
      } else {
        if (correct) deltaOpp -= BET_AMOUNT;
        else deltaOpp += BET_AMOUNT;
      }
    }

    myGarnets = Math.max(0, myGarnets + deltaMe);
    oppGarnets = Math.max(0, oppGarnets + deltaOpp);

    lastRound = { mine: m, opp: o, winner, botBets: bets, deltaMe, deltaOpp };
    phase = 'reveal';
    if (winner === 'me') sndCorrect();
    else if (winner === 'opp') sndWrong();
    else sndDeclare();
    showToast(
      `R${round}: 나 ${deltaMe >= 0 ? '+' : ''}${deltaMe} / ${oppName} ${deltaOpp >= 0 ? '+' : ''}${deltaOpp}`,
      deltaMe > deltaOpp ? 'good' : deltaMe < deltaOpp ? 'bad' : 'neutral'
    );

    setTimeout(() => {
      mySelection = null;
      myReveal = null;
      oppReveal = null;
      myCommitted = false;
      oppCommitted = false;
      lastRound = null;
      round += 1;
      if (round > ROUNDS) {
        phase = 'done';
        setTimeout(() => sndEnd(), 200);
        if (myGarnets > oppGarnets) setTimeout(() => sndBonus(), 100);
      } else {
        phase = 'pick';
      }
    }, 4000);
  }

  function handleMsg(msg: WsMsg) {
    if (!msg.from || msg.from === you) return;
    if (msg.type === 'smt_commit') {
      oppCommitted = true;
      if (myCommitted) revealMine();
    } else if (msg.type === 'smt_reveal') {
      oppReveal = msg.sym;
      if (myReveal) tryResolve();
    } else if (msg.type === 'smt_restart') {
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
    myGarnets = START_GARNETS;
    oppGarnets = START_GARNETS;
    mySelection = null;
    myCommitted = false;
    oppCommitted = false;
    myReveal = null;
    oppReveal = null;
    round = 1;
    lastRound = null;
    phase = ready ? 'pick' : 'wait';
    if (!fromOpp) ws.send({ type: 'smt_restart' });
  }
</script>

<div class="smt">
  {#if !ready}
    <div class="waiting"><div class="spin">☀️🌙⭐</div><p>상대 입장 대기…</p></div>
  {:else}
    <div class="topbar">
      <div class="side me" class:active={phase === 'pick' && !myCommitted}>
        <div class="lbl">나</div>
        <div class="val">{myGarnets} <small>가넷</small></div>
      </div>
      <div class="middle">
        <div class="round">R {round > ROUNDS ? ROUNDS : round} / {ROUNDS}</div>
        <div class="phase">
          {#if phase === 'pick'}
            {myCommitted && oppCommitted ? '공개…' : myCommitted ? '상대 대기' : oppCommitted ? '상대 골랐다!' : '카드 선택'}
          {:else if phase === 'reveal'}결과
          {:else if phase === 'done'}게임 종료{/if}
        </div>
      </div>
      <div class="side opp" class:active={phase === 'pick' && !oppCommitted}>
        <div class="lbl">{oppName}</div>
        <div class="val">{oppGarnets} <small>가넷</small></div>
      </div>
    </div>

    {#if toast}<div class="toast {toast.tone}">{toast.text}</div>{/if}

    <!-- 봇 배팅자 5명 -->
    <div class="bettors">
      <div class="bettors-head">🎲 배팅자 {NUM_BOTS}명 (이번 라운드 예측)</div>
      <div class="bettors-list">
        {#each currentBots as b, i}
          {@const correct = lastRound ? b.predict === (b.target === 'me' ? lastRound.mine : lastRound.opp) : null}
          <div class="bettor" class:correct={correct === true} class:wrong={correct === false}>
            <span class="bn">B{i + 1}</span>
            <span class="bt">{b.target === 'me' ? '나' : oppName}</span>
            <span class="bp">{ICONS[b.predict]}</span>
          </div>
        {/each}
      </div>
      <p class="hint">봇 적중 = 그 플레이어 −{BET_AMOUNT}, 빗나감 = +{BET_AMOUNT}</p>
    </div>

    <!-- 카드 공개 -->
    <div class="reveal-row">
      <div class="reveal me">
        <div class="lbl">나</div>
        {#if mySelection !== null && (phase === 'reveal' || (myCommitted && oppCommitted))}
          <div class="big">{ICONS[mySelection]}</div>
        {:else if myCommitted}
          <div class="big back">?</div>
        {:else}
          <div class="big empty">—</div>
        {/if}
      </div>
      <div class="vs">VS</div>
      <div class="reveal opp">
        <div class="lbl">{oppName}</div>
        {#if lastRound && phase === 'reveal'}
          <div class="big">{ICONS[lastRound.opp]}</div>
        {:else if oppCommitted}
          <div class="big back">?</div>
        {:else}
          <div class="big empty">—</div>
        {/if}
      </div>
    </div>

    {#if phase === 'pick' && !myCommitted}
      <div class="picks">
        {#each SYMS as sym (sym)}
          <button class="pick" class:active={mySelection === sym} on:click={() => selectSym(sym)}>
            <span class="ic">{ICONS[sym]}</span>
            <span class="nm">{NAMES[sym]}</span>
          </button>
        {/each}
      </div>
      <div class="actions">
        <button class="primary" disabled={!mySelection} on:click={commitChoice}>제출</button>
      </div>
    {/if}

    {#if lastRound && phase === 'reveal'}
      <div class="settle">
        <h4>R{round} 정산</h4>
        <div>나 {lastRound.deltaMe >= 0 ? '+' : ''}{lastRound.deltaMe}가넷 / {oppName} {lastRound.deltaOpp >= 0 ? '+' : ''}{lastRound.deltaOpp}가넷</div>
        <div class="dim">{lastRound.winner === 'me' ? `나 RPS 승 +${ROUND_WIN_REWARD}` : lastRound.winner === 'opp' ? `상대 RPS 승` : 'RPS 무승부'}</div>
      </div>
    {/if}

    {#if phase === 'done'}
      <div class="result">
        <h3>{myGarnets > oppGarnets ? '🏆 승리!' : myGarnets < oppGarnets ? '😔 패배' : '🤝 무승부'}</h3>
        <p>나 {myGarnets} : {oppGarnets} {oppName} 가넷</p>
        <button class="primary" on:click={() => restart()}>다시</button>
      </div>
    {/if}

    <details class="rules">
      <summary>룰 (지니어스)</summary>
      <ul>
        <li>각자 시작 가넷 {START_GARNETS} · 6라운드</li>
        <li>매 라운드 ☀️·🌙·⭐ 중 1장 비밀 선택 (봇 베팅 후 동시 공개)</li>
        <li>봇 배팅자 {NUM_BOTS}명이 각자 한 플레이어의 카드를 예측</li>
        <li><strong>RPS</strong>: ☀️ &gt; 🌙 &gt; ⭐ &gt; ☀️ — 승자 +{ROUND_WIN_REWARD}가넷, 패자 −{ROUND_WIN_REWARD}</li>
        <li>봇 예측 적중 시 그 플레이어 −{BET_AMOUNT}가넷, 빗나감 시 +{BET_AMOUNT}</li>
        <li>6라운드 후 가넷 많은 쪽 승</li>
      </ul>
    </details>
  {/if}
</div>

<style>
  .smt { max-width: 720px; margin: 0 auto; }
  .waiting { text-align: center; padding: 60px 20px; background: rgba(255,255,255,0.04); border-radius: 14px; }
  .waiting .spin { font-size: 32px; }
  .topbar { display: grid; grid-template-columns: 1fr auto 1fr; gap: 12px; padding: 12px; background: rgba(255,255,255,0.04); border-radius: 12px; margin-bottom: 14px; align-items: center; }
  .side { padding: 8px 14px; border: 2px solid transparent; border-radius: 10px; background: rgba(255,255,255,0.04); }
  .side.me { text-align: left; } .side.opp { text-align: right; }
  .side.active { border-color: #fb923c; background: rgba(251,146,60,0.1); }
  .side .lbl { font-size: 11px; color: #8895a3; }
  .side .val { font-size: 24px; font-weight: 800; color: #ffd166; }
  .side .val small { font-size: 10px; color: #8895a3; font-weight: 500; }
  .middle { text-align: center; }
  .round { font-size: 11px; color: #8895a3; }
  .phase { font-size: 14px; font-weight: 700; }

  .toast { position: fixed; top: 80px; left: 50%; transform: translateX(-50%); padding: 10px 22px; border-radius: 10px; font-weight: 700; z-index: 50; }
  .toast.good { background: rgba(62,207,142,0.95); color: #0a0d11; }
  .toast.bad { background: rgba(232,69,69,0.95); color: #fff; }
  .toast.neutral { background: rgba(255,209,102,0.95); color: #0a0d11; }

  .bettors {
    background: rgba(255,255,255,0.03); border-radius: 12px;
    padding: 10px 14px; margin-bottom: 14px;
  }
  .bettors-head { font-size: 12px; color: #c0c8d2; margin-bottom: 8px; }
  .bettors-list { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; }
  .bettor {
    display: flex; flex-direction: column; align-items: center; gap: 1px;
    padding: 6px 4px; background: rgba(255,255,255,0.04); border-radius: 8px;
    border: 2px solid transparent;
    font-size: 11px;
  }
  .bettor.correct { border-color: rgba(62,207,142,0.6); background: rgba(62,207,142,0.1); }
  .bettor.wrong { border-color: rgba(232,69,69,0.4); }
  .bettor .bn { color: #8895a3; font-size: 10px; }
  .bettor .bt { color: #c0c8d2; font-size: 11px; }
  .bettor .bp { font-size: 18px; }
  .hint { color: #8895a3; font-size: 11px; margin-top: 6px; }

  .reveal-row { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: 16px; padding: 22px 12px; background: rgba(255,255,255,0.03); border-radius: 14px; margin-bottom: 14px; }
  .reveal { text-align: center; }
  .reveal .lbl { font-size: 11px; color: #8895a3; margin-bottom: 4px; }
  .vs { color: #8895a3; font-weight: 800; letter-spacing: 2px; }
  .big { font-size: 56px; line-height: 1; }
  .big.back { color: #6c7886; }
  .big.empty { color: #4a525d; font-size: 36px; }

  .picks { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; margin-bottom: 12px; }
  .pick {
    background: rgba(255,255,255,0.05); border: 2px solid rgba(255,255,255,0.1);
    border-radius: 12px; padding: 14px 8px;
    display: flex; flex-direction: column; align-items: center; gap: 4px;
    cursor: pointer;
  }
  .pick:hover { background: rgba(255,255,255,0.1); }
  .pick.active { border-color: #fb923c; background: rgba(251,146,60,0.15); }
  .pick .ic { font-size: 36px; }
  .pick .nm { font-size: 13px; color: #c0c8d2; }
  .actions { text-align: center; }
  .primary { background: #fb923c; color: #0a0d11; border: none; border-radius: 10px; padding: 10px 28px; font-weight: 700; cursor: pointer; }
  .primary:disabled { opacity: 0.4; cursor: not-allowed; }

  .settle { background: rgba(255,255,255,0.04); border-radius: 10px; padding: 10px 14px; margin-top: 8px; font-size: 13px; }
  .settle h4 { margin: 0 0 4px; font-size: 13px; color: #c0c8d2; }
  .settle .dim { color: #8895a3; font-size: 12px; margin-top: 4px; }

  .result { text-align: center; padding: 18px; background: rgba(255,255,255,0.05); border-radius: 14px; margin-top: 10px; }
  .result h3 { margin: 0 0 6px; }

  .rules { background: rgba(255,255,255,0.03); border-radius: 10px; padding: 10px 14px; margin-top: 12px; font-size: 12px; color: #c0c8d2; }
  .rules summary { cursor: pointer; color: #8895a3; }
  .rules ul { margin: 8px 0 0 18px; padding: 0; }

  @media (max-width: 600px) {
    .bettors-list { grid-template-columns: repeat(5, 1fr); gap: 4px; }
    .bettor .bp { font-size: 16px; }
    .big { font-size: 44px; }
  }
</style>
