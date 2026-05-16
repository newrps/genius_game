<script lang="ts">
  // 단순화된 인디언 홀덤 (2~5인)
  // - 라운드마다 각 플레이어 1~10 중 1장 (자기 카드 X, 남의 카드 O)
  // - 모두 1칩 ante → 차례로 베팅 (이전 max에 맞추거나 raise) 또는 폴드
  // - 모두 베팅 끝나면 공개. 최고 카드 승, 폴더는 베팅 회수 X
  import { onDestroy } from 'svelte';
  import type { GameWs, Player, WsMsg } from '$lib/ws';
  import { sndClick, sndDeclare, sndCorrect, sndWrong, sndBonus, sndEnd } from '$lib/sound';

  export let ws: GameWs;
  export let you: string;
  export let players: Player[];
  export const capacity: number = 5;

  type RoundState = {
    n: number;
    cards: Record<string, number>; // playerId → card (own = -1 표시 안 함, 다른 플레이어로부터 받음)
    chips: Record<string, number>; // 잔여 칩
    bets: Record<string, number>; // 이번 라운드 베팅
    folded: Record<string, boolean>;
    turn: string | null; // 현재 베팅할 플레이어
    pot: number;
    phase: 'wait' | 'deal' | 'bet' | 'reveal' | 'between' | 'gameover';
    order: string[]; // 플레이어 순서
  };

  const STARTING_CHIPS = 20;
  let round: RoundState = {
    n: 0,
    cards: {},
    chips: {},
    bets: {},
    folded: {},
    turn: null,
    pot: 0,
    phase: 'wait',
    order: []
  };
  let myCardCommit: number | null = null; // 내가 발표한 내 카드 — UI에서 숨김
  let raiseAmount = 1;
  let lastResult: { winner: string | null; cards: Record<string, number>; pot: number } | null = null;
  let toast: { text: string; tone: 'good' | 'bad' | 'neutral' } | null = null;
  let toastT: ReturnType<typeof setTimeout> | null = null;

  function showToast(t: string, tone: 'good' | 'bad' | 'neutral') {
    toast = { text: t, tone };
    if (toastT) clearTimeout(toastT);
    toastT = setTimeout(() => (toast = null), 1800);
  }

  $: ready = players.length >= 2;
  // dealer = 가장 먼저 입장한 사람 (joined_at 오름차순)
  $: dealer = players.length > 0
    ? [...players].sort((a, b) => (a.joined_at ?? 0) - (b.joined_at ?? 0))[0].id
    : '';
  $: iAmDealer = dealer === you;

  function startRound() {
    if (!iAmDealer) return;
    const order = [...players].map((p) => p.id);
    const cards: Record<string, number> = {};
    const chips: Record<string, number> = {};
    for (const p of players) {
      cards[p.id] = 1 + Math.floor(Math.random() * 10);
      chips[p.id] = round.chips[p.id] ?? STARTING_CHIPS;
    }
    ws.send({ type: 'ip_deal', cards, chips, order, n: round.n + 1 });
  }

  function handleMsg(msg: WsMsg) {
    if (msg.type === 'ip_deal') {
      sndDeclare();
      const cards = { ...msg.cards };
      const chips = { ...msg.chips };
      // 모든 플레이어가 1칩씩 ante
      const bets: Record<string, number> = {};
      for (const id of msg.order) {
        bets[id] = 1;
        chips[id] = (chips[id] ?? STARTING_CHIPS) - 1;
      }
      // 내 카드는 화면에서 숨김 (myCardCommit 으로만 추적)
      myCardCommit = cards[you];
      const pot = Object.values(bets).reduce((a, b) => a + b, 0);
      round = {
        n: msg.n,
        cards,
        chips,
        bets,
        folded: {},
        turn: msg.order[0],
        pot,
        phase: 'bet',
        order: msg.order
      };
      lastResult = null;
      raiseAmount = 1;
      showToast(`R${msg.n} 시작 — 카드 분배`, 'neutral');
    } else if (msg.type === 'ip_action') {
      const actor = msg.from;
      if (round.phase !== 'bet' || round.turn !== actor) return;
      if (msg.action === 'fold') sndWrong();
      else if (msg.action === 'raise') sndDeclare();
      else sndClick();
      const newBets = { ...round.bets };
      const newFolded = { ...round.folded };
      const newChips = { ...round.chips };
      let pot = round.pot;
      if (msg.action === 'fold') {
        newFolded[actor] = true;
      } else if (msg.action === 'call') {
        const max = Math.max(...Object.values(newBets));
        const need = max - (newBets[actor] ?? 0);
        const pay = Math.min(need, newChips[actor] ?? 0);
        newBets[actor] = (newBets[actor] ?? 0) + pay;
        newChips[actor] = (newChips[actor] ?? 0) - pay;
        pot += pay;
      } else if (msg.action === 'raise') {
        const max = Math.max(...Object.values(newBets));
        const target = max + (msg.amount ?? 1);
        const need = target - (newBets[actor] ?? 0);
        const pay = Math.min(need, newChips[actor] ?? 0);
        newBets[actor] = (newBets[actor] ?? 0) + pay;
        newChips[actor] = (newChips[actor] ?? 0) - pay;
        pot += pay;
      }
      const nextTurn = nextActivePlayer(actor, round.order, newFolded);
      round = {
        ...round,
        bets: newBets,
        folded: newFolded,
        chips: newChips,
        pot,
        turn: nextTurn
      };
      // 종료 조건: 살아남은 플레이어 1명 또는 모두 같은 베팅으로 정리
      const alive = round.order.filter((id) => !newFolded[id]);
      if (alive.length <= 1) {
        finalizeRound();
        return;
      }
      const allCalled = alive.every((id) => newBets[id] === Math.max(...Object.values(newBets)));
      // 한 바퀴 돌고 모두 call이면 종료
      if (allCalled && msg.completes_round) {
        finalizeRound();
      }
    } else if (msg.type === 'ip_reveal') {
      // dealer가 결과 확정 후 모든 플레이어 카드 공개
      const winner = msg.winner;
      const pot = msg.pot;
      if (winner === you) sndBonus();
      else if (winner) sndWrong();
      else sndDeclare();
      const newChips = { ...round.chips };
      if (winner) newChips[winner] = (newChips[winner] ?? 0) + pot;
      lastResult = { winner, cards: round.cards, pot };
      round = { ...round, chips: newChips, phase: 'reveal' };
      myCardCommit = null;
      setTimeout(() => {
        // 다음 라운드 또는 게임 종료
        const eliminated = round.order.filter((id) => (newChips[id] ?? 0) <= 0);
        if (eliminated.length >= round.order.length - 1) {
          round = { ...round, phase: 'gameover' };
          setTimeout(() => sndEnd(), 200);
        } else {
          round = { ...round, phase: 'between' };
          if (iAmDealer) setTimeout(() => startRound(), 1500);
        }
      }, 3500);
    } else if (msg.type === 'ip_restart') {
      round = { n: 0, cards: {}, chips: {}, bets: {}, folded: {}, turn: null, pot: 0, phase: 'wait', order: [] };
      lastResult = null;
    }
  }

  function nextActivePlayer(current: string, order: string[], folded: Record<string, boolean>) {
    const idx = order.indexOf(current);
    for (let i = 1; i <= order.length; i++) {
      const cand = order[(idx + i) % order.length];
      if (!folded[cand]) return cand;
    }
    return current;
  }

  // 라운드 종료 후 dealer가 승자 계산하여 broadcast
  function finalizeRound() {
    if (!iAmDealer) return;
    const alive = round.order.filter((id) => !round.folded[id]);
    let winner: string | null = null;
    if (alive.length === 1) {
      winner = alive[0];
    } else if (alive.length > 1) {
      let best = -1;
      for (const id of alive) {
        if (round.cards[id] > best) {
          best = round.cards[id];
          winner = id;
        } else if (round.cards[id] === best) {
          winner = null; // 동점 → 무승부 (pot 사라짐)
        }
      }
    }
    ws.send({ type: 'ip_reveal', winner, pot: round.pot });
  }

  function doAction(action: 'fold' | 'call' | 'raise', amount?: number) {
    if (round.turn !== you) return;
    // 한 바퀴 종료 판단: 모든 살아있는 플레이어가 베팅한 후 마지막 콜이면 round 종료
    const aliveOrder = round.order.filter((id) => !round.folded[id]);
    const myIdx = aliveOrder.indexOf(you);
    const isLast = myIdx === aliveOrder.length - 1;
    const max = Math.max(...Object.values(round.bets));
    const willCompleteRound =
      isLast &&
      action === 'call' &&
      aliveOrder.slice(0, -1).every((id) => round.bets[id] === max);
    ws.send({ type: 'ip_action', action, amount, completes_round: willCompleteRound });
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

  function getName(id: string) {
    return players.find((p) => p.id === id)?.name ?? id.slice(0, 4);
  }

  function restart() {
    ws.send({ type: 'ip_restart' });
  }

  $: maxBet = round.bets ? Math.max(0, ...Object.values(round.bets)) : 0;
  $: myBet = round.bets[you] ?? 0;
  $: needToCall = maxBet - myBet;
  $: myChips = round.chips[you] ?? 0;
  $: myTurn = round.turn === you && round.phase === 'bet';
</script>

<div class="ip">
  {#if !ready}
    <div class="waiting">
      <div class="spin">🎴</div>
      <p>플레이어 입장 대기 중…</p>
      <p class="hint">2~5인 가능. 방 코드 공유 → 모두 입장 → 진행자가 시작</p>
    </div>
  {:else if round.phase === 'wait'}
    <div class="waiting">
      <div class="spin">🎴</div>
      <p>플레이어 {players.length}명 입장 완료</p>
      {#if iAmDealer}
        <button class="primary start-btn" on:click={startRound}>게임 시작</button>
        <p class="hint">진행자(첫 입장자)만 시작 가능</p>
      {:else}
        <p class="hint">진행자가 시작할 때까지 대기 중…</p>
      {/if}
    </div>
  {:else}
    <div class="topbar">
      <div class="lbl">라운드 {round.n}</div>
      <div class="pot">팟 {round.pot}</div>
    </div>

    {#if toast}<div class="toast {toast.tone}">{toast.text}</div>{/if}

    <!-- 다른 플레이어들의 카드 (자기 카드는 숨김) -->
    <div class="opps">
      {#each round.order as pid}
        {#if pid !== you}
          {@const folded = round.folded[pid]}
          {@const isTurn = round.turn === pid && round.phase === 'bet'}
          <div class="opp" class:folded class:turn={isTurn}>
            <div class="name">{getName(pid)}</div>
            <div class="card show" class:lo={round.cards[pid] <= 5}>
              {round.phase === 'reveal' || round.phase === 'gameover' ? round.cards[pid] : round.cards[pid]}
            </div>
            <div class="info">
              <span>칩 {round.chips[pid] ?? 0}</span>
              <span>베팅 {round.bets[pid] ?? 0}</span>
              {#if folded}<span class="fold">폴드</span>{/if}
            </div>
          </div>
        {/if}
      {/each}
    </div>

    <!-- 내 자리 -->
    <div class="me-area">
      <div class="me-card-row">
        <div class="card" class:hidden={round.phase !== 'reveal' && round.phase !== 'gameover'}>
          {round.phase === 'reveal' || round.phase === 'gameover' ? round.cards[you] : '?'}
        </div>
        <div class="me-info">
          <div class="me-name">나 {round.turn === you ? '🎯' : ''}</div>
          <div>칩 {myChips}</div>
          <div>베팅 {myBet}</div>
          {#if round.folded[you]}<div class="fold">폴드</div>{/if}
        </div>
      </div>
    </div>

    <!-- 액션 -->
    {#if round.phase === 'bet'}
      <div class="actions">
        {#if myTurn && !round.folded[you]}
          <button class="act fold" on:click={() => doAction('fold')}>폴드</button>
          <button class="act call" on:click={() => doAction('call')} disabled={needToCall > myChips}>
            {needToCall > 0 ? `콜 (${needToCall})` : '체크'}
          </button>
          <div class="raise">
            <input type="number" min="1" max={myChips - needToCall} bind:value={raiseAmount} />
            <button class="act raise-btn" on:click={() => doAction('raise', raiseAmount)} disabled={raiseAmount < 1 || raiseAmount + needToCall > myChips}>
              레이즈 +{raiseAmount}
            </button>
          </div>
        {:else}
          <div class="prompt">
            {round.turn ? `${getName(round.turn)} 차례` : '대기'}
          </div>
        {/if}
      </div>
    {/if}

    {#if round.phase === 'reveal' && lastResult}
      <div class="result">
        <h3>
          {lastResult.winner === null
            ? '🤝 무승부 (팟 소멸)'
            : lastResult.winner === you
            ? `🏆 승리! +${lastResult.pot}`
            : `${getName(lastResult.winner)} 승리`}
        </h3>
      </div>
    {/if}

    {#if round.phase === 'gameover'}
      <div class="result">
        <h3>게임 종료</h3>
        <p>{Object.entries(round.chips).filter(([, c]) => c > 0).map(([id, c]) => `${getName(id)} ${c}칩`).join(' · ')}</p>
        {#if iAmDealer}
          <button class="primary" on:click={restart}>다시 하기</button>
        {/if}
      </div>
    {/if}

    <details class="rules">
      <summary>룰 (단순화 인디언 홀덤)</summary>
      <ul>
        <li>각자 1~10 카드 1장 — 자기 카드 안 보임, 남 카드 보임</li>
        <li>시작 칩 {STARTING_CHIPS} · 매 라운드 1칩 ante</li>
        <li>차례로 폴드 / 콜 / 레이즈</li>
        <li>한 바퀴 다 콜되면 공개 — 최고 카드 승, 동점 무승부 (팟 소멸)</li>
        <li>칩 0이 되면 탈락. 1인 남으면 게임 종료</li>
      </ul>
    </details>
  {/if}
</div>

<style>
  .ip { max-width: 720px; margin: 0 auto; }
  .waiting { text-align: center; padding: 60px 20px; background: rgba(255,255,255,0.04); border-radius: 14px; }
  .waiting .spin { font-size: 36px; }
  .waiting .hint { font-size: 12px; color: #8895a3; margin-top: 6px; }
  .start-btn {
    background: linear-gradient(135deg, #ff6b9d, #c2185b);
    color: #fff;
    border: none;
    border-radius: 12px;
    padding: 14px 36px;
    font-size: 18px;
    font-weight: 800;
    cursor: pointer;
    margin: 14px 0 4px;
    box-shadow: 0 4px 14px rgba(255,107,157,0.4);
  }
  .start-btn:hover { transform: translateY(-2px); }

  .topbar {
    display: flex;
    justify-content: space-between;
    padding: 10px 14px;
    background: rgba(255,255,255,0.04);
    border-radius: 10px;
    margin-bottom: 12px;
  }
  .topbar .lbl { color: #8895a3; font-size: 12px; }
  .topbar .pot { color: #ffd166; font-weight: 700; font-size: 16px; }

  .toast {
    position: fixed; top: 80px; left: 50%;
    transform: translateX(-50%);
    padding: 10px 22px; border-radius: 10px;
    font-weight: 700; z-index: 50;
  }
  .toast.good { background: rgba(62,207,142,0.95); color: #0a0d11; }
  .toast.bad { background: rgba(232,69,69,0.95); color: #fff; }
  .toast.neutral { background: rgba(255,209,102,0.95); color: #0a0d11; }

  .opps {
    display: flex;
    gap: 10px;
    flex-wrap: wrap;
    justify-content: center;
    margin-bottom: 16px;
  }
  .opp {
    background: rgba(255,255,255,0.05);
    padding: 10px;
    border-radius: 12px;
    border: 2px solid transparent;
    text-align: center;
    min-width: 120px;
    transition: border-color 0.15s, background 0.15s;
  }
  .opp.turn { border-color: #ff6b9d; background: rgba(255,107,157,0.1); }
  .opp.folded { opacity: 0.4; }
  .name { font-size: 12px; color: #c0c8d2; margin-bottom: 6px; }
  .card {
    width: 70px; height: 96px; margin: 0 auto;
    background: linear-gradient(135deg, #f0ece2, #ffd166);
    color: #0a0d11;
    border-radius: 8px;
    display: flex; align-items: center; justify-content: center;
    font-size: 38px; font-weight: 900;
    box-shadow: 0 2px 8px rgba(0,0,0,0.3);
    border: 3px solid #d6cfb8;
  }
  .card.hidden {
    background: linear-gradient(135deg, #ff6b9d, #c2185b);
    color: #fff;
    border-color: #ff6b9d;
  }
  .card.lo { background: linear-gradient(135deg, #c0c8d2, #8895a3); color: #1a1d22; }
  .info { display: flex; gap: 8px; justify-content: center; font-size: 11px; color: #c0c8d2; margin-top: 6px; }
  .info .fold { color: #ff6b6b; }

  .me-area {
    background: rgba(255,107,157,0.08);
    border-radius: 12px;
    padding: 12px;
    margin-bottom: 12px;
  }
  .me-card-row { display: flex; gap: 14px; align-items: center; justify-content: center; }
  .me-info { display: flex; flex-direction: column; gap: 2px; font-size: 13px; color: #c0c8d2; }
  .me-info .me-name { color: #ffd166; font-weight: 700; font-size: 14px; }
  .me-info .fold { color: #ff6b6b; font-weight: 700; }

  .actions {
    background: rgba(255,255,255,0.03);
    border-radius: 12px;
    padding: 12px;
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
    justify-content: center;
  }
  .act {
    padding: 8px 16px;
    border-radius: 8px;
    border: 1px solid rgba(255,255,255,0.12);
    background: rgba(255,255,255,0.06);
    color: #e8edf3;
    cursor: pointer;
    font-size: 13px;
    font-weight: 600;
  }
  .act:hover:not(:disabled) { background: rgba(255,255,255,0.1); }
  .act:disabled { opacity: 0.4; cursor: not-allowed; }
  .act.fold { background: rgba(232,69,69,0.18); border-color: rgba(232,69,69,0.4); color: #ff8e8e; }
  .act.call { background: rgba(102,179,255,0.18); border-color: rgba(102,179,255,0.4); color: #9bc8ff; }
  .act.raise-btn { background: rgba(255,209,102,0.18); border-color: rgba(255,209,102,0.4); color: #ffd166; }
  .raise { display: flex; gap: 4px; align-items: center; }
  .raise input {
    width: 60px;
    background: rgba(255,255,255,0.06);
    color: #e8edf3;
    border: 1px solid rgba(255,255,255,0.12);
    border-radius: 6px;
    padding: 6px 8px;
    text-align: center;
    font-size: 13px;
  }
  .prompt { color: #8895a3; font-size: 13px; padding: 8px 0; }

  .result {
    text-align: center;
    padding: 18px;
    background: rgba(255,255,255,0.05);
    border-radius: 12px;
    margin-top: 12px;
  }
  .result h3 { margin: 0 0 6px; }
  .primary { background: #ff6b9d; color: #fff; border: none; padding: 10px 24px; border-radius: 10px; font-weight: 700; cursor: pointer; }

  .rules {
    background: rgba(255,255,255,0.03);
    border-radius: 10px;
    padding: 10px 14px;
    margin-top: 12px;
    font-size: 12px; color: #c0c8d2;
  }
  .rules summary { cursor: pointer; color: #8895a3; }
  .rules ul { margin: 8px 0 0 18px; padding: 0; }

  @media (max-width: 600px) {
    .card { width: 56px; height: 78px; font-size: 30px; }
  }
</style>
