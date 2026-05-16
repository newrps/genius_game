<script lang="ts">
  // 베팅 가위바위보 (지니어스 룰 — 봇 관전자 3명 + 후보 2P + 베팅)
  // 매 라운드:
  //   1. 모두 카드 제출 (후보 2 + 봇 3, 비공개)
  //   2. 후보들 베팅 (자기 vs 각 봇 + 자기 vs 상대 — "내가 이긴다"에 칩 분배)
  //   3. 동시 공개 → 직접 승리 보상 + 베팅 정산 (적중 2배, 빗나감 회수)
  // 6라운드 후 칩 많은 쪽 승.
  import { onDestroy } from 'svelte';
  import type { GameWs, Player, WsMsg } from '$lib/ws';
  import { sndClick, sndDeclare, sndCorrect, sndWrong, sndBonus, sndEnd } from '$lib/sound';

  export let ws: GameWs;
  export let you: string;
  export let players: Player[];
  export const capacity: number = 2;

  type Move = 'rock' | 'paper' | 'scissors';
  const ICONS: Record<Move, string> = { rock: '✊', paper: '✋', scissors: '✌️' };
  const NAMES: Record<Move, string> = { rock: '바위', paper: '보', scissors: '가위' };
  const MOVES: Move[] = ['rock', 'paper', 'scissors'];

  const ROUNDS = 6;
  const NUM_WATCHERS = 3;
  const ROUND_REWARDS = [1, 1, 2, 2, 3, 3]; // 라운드별 직접 RPS 승리 칩
  const START_CHIPS = 1;

  type BetTargets = 'w0' | 'w1' | 'w2' | 'opp';
  type Bets = Record<BetTargets, number>;

  const stateStore = ws.state;
  $: state = $stateStore;
  $: seed = state?.room?.seed ?? 0;

  // mulberry32 — 룸 시드 + 라운드 + 봇 인덱스로 결정적
  function rngBotMove(roomSeed: number, round: number, idx: number): Move {
    let a = ((roomSeed >>> 0) ^ (round * 1009) ^ (idx * 7919)) >>> 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    const r = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    return r < 1 / 3 ? 'rock' : r < 2 / 3 ? 'paper' : 'scissors';
  }

  function beats(a: Move, b: Move): 'a' | 'b' | 'tie' {
    if (a === b) return 'tie';
    if (
      (a === 'rock' && b === 'scissors') ||
      (a === 'paper' && b === 'rock') ||
      (a === 'scissors' && b === 'paper')
    ) return 'a';
    return 'b';
  }

  let myChips = START_CHIPS;
  let oppChips = START_CHIPS;
  let round = 1;
  let phase: 'wait' | 'pick' | 'reveal' | 'between' | 'done' = 'wait';
  let myCard: Move | null = null;
  let myBets: Bets = { w0: 0, w1: 0, w2: 0, opp: 0 };
  let myCommitted = false;
  let oppCommitted = false;
  let oppReveal: { card: Move; bets: Bets } | null = null;
  let myReveal: { card: Move; bets: Bets } | null = null;

  // 라운드 결과 저장
  let lastResult: {
    botCards: Move[];
    myCard: Move;
    oppCard: Move;
    myBets: Bets;
    oppBets: Bets;
    myReward: number;
    oppReward: number;
  } | null = null;

  let toast: { text: string; tone: 'good' | 'bad' | 'neutral' } | null = null;
  let toastT: ReturnType<typeof setTimeout> | null = null;

  $: ready = players.length >= 2;
  $: opp = players.find((p) => p.id !== you);
  $: oppName = opp?.name ?? '상대';
  $: botCards = ready ? Array.from({ length: NUM_WATCHERS }, (_, i) => rngBotMove(seed, round, i)) : [];

  $: if (ready && phase === 'wait') {
    phase = 'pick';
    showToast(`R${round} 시작 — 카드 + 베팅`, 'neutral');
  }

  function showToast(text: string, tone: 'good' | 'bad' | 'neutral') {
    toast = { text, tone };
    if (toastT) clearTimeout(toastT);
    toastT = setTimeout(() => (toast = null), 1800);
  }

  function selectCard(m: Move) {
    if (phase !== 'pick' || myCommitted) return;
    myCard = m;
    sndClick();
  }

  function bumpBet(t: BetTargets, delta: number) {
    if (phase !== 'pick' || myCommitted) return;
    const totalOther = (Object.keys(myBets) as BetTargets[])
      .filter((k) => k !== t)
      .reduce((s, k) => s + myBets[k], 0);
    const newVal = Math.max(0, Math.min(myChips - totalOther, myBets[t] + delta));
    myBets = { ...myBets, [t]: newVal };
    sndClick();
  }

  function totalBets(b: Bets): number {
    return b.w0 + b.w1 + b.w2 + b.opp;
  }

  function commitChoice() {
    if (phase !== 'pick' || !myCard || myCommitted) return;
    if (totalBets(myBets) > myChips) return;
    myCommitted = true;
    sndDeclare();
    ws.send({ type: 'rpsg_commit', round });
    if (oppCommitted) revealMine();
  }

  function revealMine() {
    if (myCard === null || myReveal) return;
    myReveal = { card: myCard, bets: { ...myBets } };
    ws.send({ type: 'rpsg_reveal', round, card: myCard, bets: myBets });
  }

  function tryResolve() {
    if (!myReveal || !oppReveal) return;
    const me = myReveal.card;
    const op = oppReveal.card;
    const cards = botCards;

    // 직접 승리 보상 — 봇 3 + 상대 1 = 4 매치, 라운드별 보상
    const rew = ROUND_REWARDS[Math.min(ROUND_REWARDS.length - 1, round - 1)];
    let myReward = 0;
    let oppReward = 0;
    let myWinFlags: Record<BetTargets, boolean> = { w0: false, w1: false, w2: false, opp: false };
    let oppWinFlags: Record<BetTargets, boolean> = { w0: false, w1: false, w2: false, opp: false };

    cards.forEach((bc, i) => {
      const k = (`w${i}`) as BetTargets;
      const meVsBot = beats(me, bc);
      const opVsBot = beats(op, bc);
      if (meVsBot === 'a') { myReward += rew; myWinFlags[k] = true; }
      if (opVsBot === 'a') { oppReward += rew; oppWinFlags[k] = true; }
    });
    const meVsOpp = beats(me, op);
    if (meVsOpp === 'a') { myReward += rew; myWinFlags.opp = true; }
    if (meVsOpp === 'b') { oppReward += rew; oppWinFlags.opp = true; }

    // 베팅 정산 — 적중 시 2배 (내가 베팅한 칩이 회수+1배 더), 빗나감 시 회수
    let myBetReturn = 0;
    let oppBetReturn = 0;
    (Object.keys(myReveal.bets) as BetTargets[]).forEach((k) => {
      const b = myReveal!.bets[k];
      if (b > 0) myBetReturn += myWinFlags[k] ? b * 2 : 0;
    });
    (Object.keys(oppReveal.bets) as BetTargets[]).forEach((k) => {
      const b = oppReveal!.bets[k];
      if (b > 0) oppBetReturn += oppWinFlags[k] ? b * 2 : 0;
    });

    const myBetTotal = totalBets(myReveal.bets);
    const oppBetTotal = totalBets(oppReveal.bets);

    // 칩 변동: -베팅합 (선차감) + 베팅보상 + 직접보상
    myChips = myChips - myBetTotal + myBetReturn + myReward;
    oppChips = oppChips - oppBetTotal + oppBetReturn + oppReward;

    lastResult = {
      botCards: cards,
      myCard: me,
      oppCard: op,
      myBets: myReveal.bets,
      oppBets: oppReveal.bets,
      myReward: myReward + (myBetReturn - myBetTotal),
      oppReward: oppReward + (oppBetReturn - oppBetTotal)
    };
    phase = 'reveal';
    if (myReward + myBetReturn - myBetTotal > 0) sndCorrect();
    else if (myReward + myBetReturn - myBetTotal < 0) sndWrong();
    else sndDeclare();
    showToast(
      `R${round}: 나 ${myReward + myBetReturn - myBetTotal > 0 ? '+' : ''}${myReward + myBetReturn - myBetTotal} / ${oppName} ${oppReward + oppBetReturn - oppBetTotal > 0 ? '+' : ''}${oppReward + oppBetReturn - oppBetTotal}`,
      myReward + myBetReturn - myBetTotal > oppReward + oppBetReturn - oppBetTotal ? 'good' :
      myReward + myBetReturn - myBetTotal < oppReward + oppBetReturn - oppBetTotal ? 'bad' : 'neutral'
    );

    setTimeout(() => {
      myReveal = null;
      oppReveal = null;
      myCommitted = false;
      oppCommitted = false;
      myCard = null;
      myBets = { w0: 0, w1: 0, w2: 0, opp: 0 };
      lastResult = null;
      round += 1;
      if (round > ROUNDS) {
        phase = 'done';
        setTimeout(() => sndEnd(), 200);
        if (myChips > oppChips) setTimeout(() => sndBonus(), 100);
      } else {
        phase = 'pick';
        showToast(`R${round} 시작`, 'neutral');
      }
    }, 4500);
  }

  function handleMsg(msg: WsMsg) {
    if (!msg.from || msg.from === you) return;
    if (msg.type === 'rpsg_commit') {
      oppCommitted = true;
      if (myCommitted) revealMine();
    } else if (msg.type === 'rpsg_reveal') {
      oppReveal = { card: msg.card, bets: msg.bets };
      if (myReveal) tryResolve();
    } else if (msg.type === 'rpsg_restart') {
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
    myChips = START_CHIPS;
    oppChips = START_CHIPS;
    round = 1;
    myCard = null;
    myBets = { w0: 0, w1: 0, w2: 0, opp: 0 };
    myCommitted = false;
    oppCommitted = false;
    myReveal = null;
    oppReveal = null;
    lastResult = null;
    phase = ready ? 'pick' : 'wait';
    if (!fromOpp) ws.send({ type: 'rpsg_restart' });
  }

  $: betSum = totalBets(myBets);
  $: betLeft = myChips - betSum;
  $: roundReward = ROUND_REWARDS[Math.min(ROUND_REWARDS.length - 1, round - 1)] ?? 1;
  $: myCardShow = (myReveal?.card ?? myCard ?? 'rock') as Move;
  const BET_ROWS: { k: BetTargets; l: string }[] = [
    { k: 'w0', l: '관전자 1' },
    { k: 'w1', l: '관전자 2' },
    { k: 'w2', l: '관전자 3' },
    { k: 'opp', l: 'vs 상대' }
  ];
</script>

<div class="rpsg">
  {#if !ready}
    <div class="waiting"><div class="spin">✊</div><p>상대 입장 대기…</p></div>
  {:else}
    <div class="topbar">
      <div class="side me"><div class="lbl">나</div><div class="val">{myChips}</div></div>
      <div class="middle">
        <div class="round">R {round} / {ROUNDS}</div>
        <div class="phase">
          {#if phase === 'pick'}
            {myCommitted && oppCommitted ? '공개…' :
             myCommitted ? '상대 대기 중' :
             oppCommitted ? '상대 완료!' : '카드 + 베팅'}
          {:else if phase === 'reveal'}결과
          {:else if phase === 'done'}게임 종료{/if}
        </div>
        <div class="dim">승리당 {roundReward}칩</div>
      </div>
      <div class="side opp"><div class="lbl">{oppName}</div><div class="val">{oppChips}</div></div>
    </div>

    {#if toast}<div class="toast {toast.tone}">{toast.text}</div>{/if}

    <!-- 봇 관전자 3명 -->
    <div class="watchers">
      {#each [0, 1, 2] as i}
        {@const showCard = phase === 'reveal' || (myCommitted && oppCommitted)}
        <div class="watcher" class:meWin={lastResult && beats(lastResult.myCard, lastResult.botCards[i]) === 'a'}
             class:oppWin={lastResult && beats(lastResult.oppCard, lastResult.botCards[i]) === 'a'}>
          <div class="wlbl">관전자 {i + 1}</div>
          {#if showCard}
            <div class="bcard">{ICONS[botCards[i]]}</div>
          {:else}
            <div class="bcard back">?</div>
          {/if}
          {#if lastResult}
            <div class="vrow">
              <span class="vme" class:win={beats(lastResult.myCard, lastResult.botCards[i]) === 'a'} class:lose={beats(lastResult.myCard, lastResult.botCards[i]) === 'b'}>나 {beats(lastResult.myCard, lastResult.botCards[i]) === 'a' ? '승' : beats(lastResult.myCard, lastResult.botCards[i]) === 'b' ? '패' : '무'}</span>
              <span class="vop" class:win={beats(lastResult.oppCard, lastResult.botCards[i]) === 'a'} class:lose={beats(lastResult.oppCard, lastResult.botCards[i]) === 'b'}>상대 {beats(lastResult.oppCard, lastResult.botCards[i]) === 'a' ? '승' : beats(lastResult.oppCard, lastResult.botCards[i]) === 'b' ? '패' : '무'}</span>
            </div>
          {/if}
        </div>
      {/each}
    </div>

    <!-- 후보 카드 (나 vs 상대) -->
    <div class="vs-row">
      <div class="cand me">
        <div class="lbl">내 카드</div>
        {#if (phase === 'reveal' || (myCommitted && oppCommitted)) && (myReveal?.card || myCard)}
          <div class="bcard big">{ICONS[myCardShow]}</div>
        {:else if myCommitted}
          <div class="bcard big back">?</div>
        {:else if myCard}
          <div class="bcard big preview">{ICONS[myCard]}</div>
        {:else}
          <div class="bcard big empty">—</div>
        {/if}
      </div>
      <div class="vs">VS</div>
      <div class="cand opp">
        <div class="lbl">{oppName}</div>
        {#if lastResult && phase === 'reveal'}
          <div class="bcard big">{ICONS[lastResult.oppCard]}</div>
        {:else if oppCommitted}
          <div class="bcard big back">?</div>
        {:else}
          <div class="bcard big empty">—</div>
        {/if}
      </div>
    </div>

    {#if phase === 'pick' && !myCommitted}
      <!-- 카드 선택 -->
      <div class="picks">
        {#each MOVES as m (m)}
          <button class="pick" class:active={myCard === m} on:click={() => selectCard(m)}>
            <span class="ic">{ICONS[m]}</span>
            <span class="nm">{NAMES[m]}</span>
          </button>
        {/each}
      </div>

      <!-- 베팅 -->
      {#if myChips > 0}
        <div class="bets">
          <div class="bets-head">
            베팅 ("내가 이긴다") — 남은 칩 <strong>{betLeft}</strong> / {myChips}
          </div>
          {#each BET_ROWS as b (b.k)}
            <div class="bet-row">
              <span class="bet-lbl">{b.k === 'opp' ? `vs ${oppName}` : b.l}</span>
              <button on:click={() => bumpBet(b.k, -1)} disabled={myBets[b.k] === 0}>−</button>
              <span class="bet-val">{myBets[b.k]}</span>
              <button on:click={() => bumpBet(b.k, 1)} disabled={betLeft === 0}>+</button>
            </div>
          {/each}
          <p class="hint">적중 = 2배 환수 (=순이익 +베팅), 빗나감 = 회수</p>
        </div>
      {:else}
        <p class="hint center">칩이 없어 베팅 불가 — 카드만 제출하세요</p>
      {/if}

      <div class="actions">
        <button class="primary" disabled={!myCard} on:click={commitChoice}>제출</button>
      </div>
    {/if}

    {#if lastResult && phase === 'reveal'}
      <div class="settle">
        <h4>R{round} 정산</h4>
        <div class="settle-row">
          <span>나: {lastResult.myReward >= 0 ? '+' : ''}{lastResult.myReward}칩</span>
          <span>{oppName}: {lastResult.oppReward >= 0 ? '+' : ''}{lastResult.oppReward}칩</span>
        </div>
      </div>
    {/if}

    {#if phase === 'done'}
      <div class="result">
        <h3>{myChips > oppChips ? '🏆 승리!' : myChips < oppChips ? '😔 패배' : '🤝 무승부'}</h3>
        <p>나 {myChips} : {oppChips} {oppName}</p>
        <button class="primary" on:click={() => restart()}>다시</button>
      </div>
    {/if}

    <details class="rules">
      <summary>룰</summary>
      <ul>
        <li>탈락 후보 2명(우리) + 봇 관전자 {NUM_WATCHERS}명, 시작 칩 {START_CHIPS}</li>
        <li>매 라운드 모두 가위·바위·보 카드 비공개 제출</li>
        <li>후보는 "내가 이긴다"에 칩 분배 베팅 (관전자 3명 + 상대 후보 vs 나)</li>
        <li>일제 공개 → 직접 RPS 승리: 라운드별 보상 ({ROUND_REWARDS.join('·')}칩)</li>
        <li>베팅 적중: 2배 환수 / 빗나감: 회수</li>
        <li>{ROUNDS}라운드 후 칩 많은 쪽 승</li>
      </ul>
    </details>
  {/if}
</div>

<style>
  .rpsg { max-width: 720px; margin: 0 auto; }
  .waiting { text-align: center; padding: 60px 20px; background: rgba(255,255,255,0.04); border-radius: 14px; }
  .waiting .spin { font-size: 36px; }

  .topbar { display: grid; grid-template-columns: 1fr auto 1fr; gap: 12px; padding: 12px; background: rgba(255,255,255,0.04); border-radius: 12px; margin-bottom: 14px; align-items: center; }
  .side { padding: 8px 12px; }
  .side.me { text-align: left; } .side.opp { text-align: right; }
  .side .lbl { font-size: 11px; color: #8895a3; }
  .side .val { font-size: 28px; font-weight: 800; color: #3ecf8e; }
  .middle { text-align: center; }
  .round { font-size: 11px; color: #8895a3; }
  .phase { font-size: 14px; font-weight: 700; }
  .dim { font-size: 11px; color: #8895a3; }

  .toast { position: fixed; top: 80px; left: 50%; transform: translateX(-50%); padding: 10px 22px; border-radius: 10px; font-weight: 700; z-index: 50; }
  .toast.good { background: rgba(62,207,142,0.95); color: #0a0d11; }
  .toast.bad { background: rgba(232,69,69,0.95); color: #fff; }
  .toast.neutral { background: rgba(255,209,102,0.95); color: #0a0d11; }

  .watchers { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 14px; }
  .watcher { background: rgba(255,255,255,0.03); border-radius: 10px; padding: 10px 8px; text-align: center; border: 2px solid transparent; }
  .watcher.meWin { border-color: rgba(62,207,142,0.6); }
  .watcher.oppWin { border-color: rgba(232,69,69,0.6); }
  .wlbl { font-size: 11px; color: #8895a3; margin-bottom: 4px; }
  .bcard { font-size: 32px; line-height: 1; }
  .bcard.back { color: #6c7886; }
  .bcard.empty { color: #4a525d; }
  .bcard.big { font-size: 48px; }
  .bcard.preview { opacity: 0.5; }
  .vrow { display: flex; gap: 4px; justify-content: center; font-size: 10px; margin-top: 4px; }
  .vme, .vop { padding: 1px 5px; border-radius: 4px; background: rgba(255,255,255,0.06); color: #8895a3; }
  .vme.win, .vop.win { background: rgba(62,207,142,0.2); color: #6ee5a5; }
  .vme.lose, .vop.lose { background: rgba(232,69,69,0.2); color: #ff8e8e; }

  .vs-row { display: grid; grid-template-columns: 1fr auto 1fr; gap: 14px; padding: 16px 12px; background: rgba(255,255,255,0.03); border-radius: 12px; margin-bottom: 14px; align-items: center; }
  .cand { text-align: center; }
  .cand .lbl { font-size: 11px; color: #8895a3; margin-bottom: 4px; }
  .vs { color: #8895a3; font-weight: 800; letter-spacing: 2px; }

  .picks { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; margin-bottom: 12px; }
  .pick { background: rgba(255,255,255,0.05); border: 2px solid rgba(255,255,255,0.1); border-radius: 12px; padding: 10px; cursor: pointer; display: flex; flex-direction: column; align-items: center; gap: 2px; }
  .pick:hover { background: rgba(255,255,255,0.1); }
  .pick.active { border-color: #3ecf8e; background: rgba(62,207,142,0.15); }
  .pick .ic { font-size: 28px; }
  .pick .nm { font-size: 12px; color: #c0c8d2; }

  .bets { background: rgba(255,255,255,0.04); border-radius: 12px; padding: 12px 14px; margin-bottom: 12px; }
  .bets-head { font-size: 12px; color: #c0c8d2; margin-bottom: 6px; }
  .bet-row { display: grid; grid-template-columns: 1fr auto 32px auto; gap: 6px; align-items: center; padding: 4px 0; }
  .bet-lbl { font-size: 13px; }
  .bet-row button {
    width: 28px; height: 28px; border-radius: 6px; border: none;
    background: rgba(255,255,255,0.1); color: #e8edf3; cursor: pointer; font-weight: 700;
  }
  .bet-row button:disabled { opacity: 0.3; cursor: not-allowed; }
  .bet-val { font-weight: 800; color: #ffd166; text-align: center; }
  .hint { color: #8895a3; font-size: 11px; margin-top: 4px; }
  .hint.center { text-align: center; padding: 12px 0; }

  .actions { text-align: center; margin-top: 8px; }
  .primary { background: #3ecf8e; color: #0a0d11; border: none; border-radius: 10px; padding: 10px 24px; font-weight: 700; cursor: pointer; }
  .primary:disabled { opacity: 0.4; cursor: not-allowed; }

  .settle { background: rgba(255,255,255,0.04); border-radius: 10px; padding: 10px 14px; margin-top: 8px; }
  .settle h4 { margin: 0 0 4px; font-size: 13px; color: #c0c8d2; }
  .settle-row { display: flex; justify-content: space-between; font-size: 14px; font-weight: 600; }

  .result { text-align: center; padding: 18px; background: rgba(255,255,255,0.05); border-radius: 14px; margin-top: 10px; }
  .result h3 { margin: 0 0 6px; }

  .rules { background: rgba(255,255,255,0.03); border-radius: 10px; padding: 10px 14px; margin-top: 12px; font-size: 12px; color: #c0c8d2; }
  .rules summary { cursor: pointer; color: #8895a3; }
  .rules ul { margin: 8px 0 0 18px; padding: 0; }

  @media (max-width: 600px) {
    .watchers { grid-template-columns: repeat(3, 1fr); gap: 4px; }
    .bcard { font-size: 26px; }
    .bcard.big { font-size: 38px; }
  }
</style>
