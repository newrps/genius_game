<script lang="ts" context="module">
  // 지니어스 결!합! — 3 속성 × 3값 = 27장
  // 모양: 0=원, 1=삼각, 2=사각 / 도형색: 0=빨, 1=노, 2=파 / 배경색: 0=검정, 1=회색, 2=하양
  export type Attr = 0 | 1 | 2;
  export type Card = { shape: Attr; fg: Attr; bg: Attr; id: number };

  export function buildDeck(): Card[] {
    const d: Card[] = [];
    let id = 0;
    for (let s = 0 as Attr; s < 3; s++)
      for (let f = 0 as Attr; f < 3; f++)
        for (let b = 0 as Attr; b < 3; b++)
          d.push({ shape: s, fg: f, bg: b, id: id++ });
    return d;
  }

  export function shuffle<T>(arr: T[]): T[] {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  export function isHap(a: Card, b: Card, c: Card): boolean {
    const ok = (xa: number, xb: number, xc: number) =>
      (xa === xb && xb === xc) || (xa !== xb && xb !== xc && xa !== xc);
    return ok(a.shape, b.shape, c.shape) && ok(a.fg, b.fg, c.fg) && ok(a.bg, b.bg, c.bg);
  }

  export function findAnyHap(board: Card[]): [number, number, number] | null {
    for (let i = 0; i < board.length; i++)
      for (let j = i + 1; j < board.length; j++)
        for (let k = j + 1; k < board.length; k++)
          if (isHap(board[i], board[j], board[k])) return [i, j, k];
    return null;
  }

  export function allHaps(board: Card[]): [number, number, number][] {
    const out: [number, number, number][] = [];
    for (let i = 0; i < board.length; i++)
      for (let j = i + 1; j < board.length; j++)
        for (let k = j + 1; k < board.length; k++)
          if (isHap(board[i], board[j], board[k])) out.push([i, j, k]);
    return out;
  }
</script>

<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import { sndDeclare, sndGyul, sndCorrect, sndWrong, sndBonus, sndEnd, isMuted, setMuted } from '$lib/sound';

  type Phase = 'idle' | 'turn' | 'declared' | 'between' | 'done';
  type Side = 'me' | 'bot';

  const TURN_SEC = 10;
  const DECLARE_SEC = 5;
  const TOTAL_TURNS = 10; // 5 per player, alternating
  const BOT_DIFFICULTY: { name: string; reactionMs: [number, number]; accuracy: number }[] = [
    { name: '쉬움', reactionMs: [4500, 9000], accuracy: 0.55 },
    { name: '보통', reactionMs: [3000, 7000], accuracy: 0.75 },
    { name: '어려움', reactionMs: [1800, 4500], accuracy: 0.92 }
  ];

  let difficulty = 1; // 보통

  let deck: Card[] = [];
  let board: Card[] = []; // 9장 — 결이 선언될 때까지 그대로 유지
  let foundHaps: Set<string> = new Set(); // 찾아낸 합 조합 (sorted "i,j,k")
  let scoreMe = 0;
  let scoreBot = 0;
  let turn: Side = 'me';
  let turnsRemaining = TOTAL_TURNS;
  let phase: Phase = 'idle';
  let timeLeft = 0;
  let selected: number[] = [];
  let highlight: number[] = [];
  let lastResult: { side: Side; ok: boolean; cards: number[] } | null = null;
  let toast: { text: string; tone: 'good' | 'bad' | 'neutral' } | null = null;
  let toastT: ReturnType<typeof setTimeout> | null = null;

  let tickT: ReturnType<typeof setInterval> | null = null;
  let botT: ReturnType<typeof setTimeout> | null = null;

  function showToast(text: string, tone: 'good' | 'bad' | 'neutral') {
    toast = { text, tone };
    if (toastT) clearTimeout(toastT);
    toastT = setTimeout(() => (toast = null), 1600);
  }

  function dealBoard(): Card[] {
    let b = deck.splice(0, 9);
    // 합 보장 (없으면 다시 셔플)
    let safety = 5;
    while (!findAnyHap(b) && deck.length > 0 && safety-- > 0) {
      deck = shuffle([...deck, ...b]);
      b = deck.splice(0, 9);
    }
    return b;
  }

  function hapKey(idx: number[]): string {
    return [...idx].sort((a, b) => a - b).join(',');
  }

  function start() {
    deck = shuffle(buildDeck());
    board = dealBoard();
    foundHaps = new Set();
    scoreMe = 0;
    scoreBot = 0;
    turn = Math.random() < 0.5 ? 'me' : 'bot';
    turnsRemaining = TOTAL_TURNS;
    phase = 'between';
    selected = [];
    highlight = [];
    lastResult = null;
    setTimeout(beginTurn, 800);
  }

  function beginTurn() {
    if (turnsRemaining <= 0) {
      finish();
      return;
    }
    selected = [];
    highlight = [];
    phase = 'turn';
    timeLeft = TURN_SEC;
    runTimer();
    if (turn === 'bot') scheduleBotMove();
  }

  function runTimer() {
    if (tickT) clearInterval(tickT);
    tickT = setInterval(() => {
      timeLeft -= 1;
      if (timeLeft <= 0) {
        if (tickT) clearInterval(tickT);
        timeLeft = 0;
        if (phase === 'turn') {
          // 시간 초과: 패스
          showToast(`${turn === 'me' ? '나' : '봇'} 시간초과 - 패스`, 'neutral');
          nextTurn();
        } else if (phase === 'declared') {
          // 5초 안에 호명 못함 → 오답 처리
          showToast('호명 시간 초과 −1', 'bad');
          settleAnswer(false, []);
        }
      }
    }, 1000);
  }

  function declareHap() {
    if (turn !== 'me' || phase !== 'turn') return;
    if (tickT) clearInterval(tickT);
    phase = 'declared';
    timeLeft = DECLARE_SEC;
    selected = [];
    runTimer();
    sndDeclare();
    showToast('합! 5초 안에 3장 선택', 'neutral');
  }

  function onCardClick(idx: number) {
    if (turn !== 'me' || phase !== 'declared') return;
    const at = selected.indexOf(idx);
    if (at >= 0) {
      selected = selected.filter((i) => i !== idx);
      return;
    }
    if (selected.length >= 3) return;
    selected = [...selected, idx];
    if (selected.length === 3) {
      const [a, b, c] = selected;
      const ok = isHap(board[a], board[b], board[c]);
      settleAnswer(ok, [a, b, c]);
    }
  }

  function settleAnswer(ok: boolean, cards: number[]) {
    if (tickT) clearInterval(tickT);
    lastResult = { side: turn, ok, cards };
    if (ok) {
      const key = hapKey(cards);
      if (foundHaps.has(key)) {
        // 이미 찾은 합 — 오답
        if (turn === 'me') scoreMe = Math.max(0, scoreMe - 1);
        else scoreBot = Math.max(0, scoreBot - 1);
        showToast(`${turn === 'me' ? '나' : '봇'} 이미 찾은 합 −1`, 'bad');
        lastResult = { side: turn, ok: false, cards };
        sndWrong();
      } else {
        foundHaps = new Set([...foundHaps, key]);
        if (turn === 'me') scoreMe += 1;
        else scoreBot += 1;
        showToast(`${turn === 'me' ? '나' : '봇'} 정답 +1 (${foundHaps.size}개째)`, 'good');
        sndCorrect();
      }
      // 카드는 보드에 그대로 — 결 선언 전까지 유지
    } else {
      if (turn === 'me') scoreMe = Math.max(0, scoreMe - 1);
      else scoreBot = Math.max(0, scoreBot - 1);
      showToast(`${turn === 'me' ? '나' : '봇'} 오답 −1`, 'bad');
      sndWrong();
    }
    selected = [];
    phase = 'between';
    setTimeout(() => {
      lastResult = null;
      nextTurn();
    }, 1400);
  }

  function declareGyul(actor: Side) {
    if (phase !== 'turn' || turn !== actor) return;
    if (tickT) clearInterval(tickT);
    const all = allHaps(board);
    const unfound = all.filter((h) => !foundHaps.has(hapKey(h)));
    sndGyul();
    if (unfound.length === 0) {
      // 결 정답: +3, 새 9장으로 갈아치움 + foundHaps 초기화
      if (actor === 'me') scoreMe += 3;
      else scoreBot += 3;
      showToast(`${actor === 'me' ? '나' : '봇'} 결! 정답 +3 (찾은 합 ${foundHaps.size}개)`, 'good');
      setTimeout(() => sndBonus(), 250);
      deck = shuffle([...deck, ...board]);
      let nb = deck.splice(0, 9);
      // 새 9장에 합 1개 이상 보장
      let safety = 5;
      while (!findAnyHap(nb) && deck.length > 0 && safety-- > 0) {
        deck = shuffle([...deck, ...nb]);
        nb = deck.splice(0, 9);
      }
      board = nb;
      foundHaps = new Set();
    } else {
      // 결 오답: -1, 못 찾은 합 한 조합 노출
      if (actor === 'me') scoreMe = Math.max(0, scoreMe - 1);
      else scoreBot = Math.max(0, scoreBot - 1);
      showToast(`${actor === 'me' ? '나' : '봇'} 결! 오답 −1 (남은 합 ${unfound.length}개)`, 'bad');
      setTimeout(() => sndWrong(), 250);
      highlight = unfound[0];
      setTimeout(() => { highlight = []; }, 1500);
    }
    phase = 'between';
    selected = [];
    setTimeout(() => {
      lastResult = null;
      nextTurn();
    }, 1700);
  }

  function nextTurn() {
    turnsRemaining -= 1;
    if (turnsRemaining <= 0) {
      finish();
      return;
    }
    turn = turn === 'me' ? 'bot' : 'me';
    setTimeout(beginTurn, 600);
  }

  function finish() {
    if (tickT) clearInterval(tickT);
    if (botT) clearTimeout(botT);
    phase = 'done';
    setTimeout(() => sndEnd(), 200);
  }

  function scheduleBotMove() {
    if (botT) clearTimeout(botT);
    const conf = BOT_DIFFICULTY[difficulty];
    const all = allHaps(board);
    const unfound = all.filter((h) => !foundHaps.has(hapKey(h)));

    // 미발견 합 없음 → 결 선언 (정확도 따라 가끔 오인)
    if (unfound.length === 0) {
      if (Math.random() < conf.accuracy) {
        const ms = conf.reactionMs[0];
        botT = setTimeout(() => {
          if (phase !== 'turn' || turn !== 'bot') return;
          declareGyul('bot');
        }, ms);
        return;
      }
      // 못 알아채면 패스
    }

    const willFind = unfound.length > 0 && Math.random() < conf.accuracy;
    // 미발견 합 있는데 가끔 결 오인 선언 (장난스러운 실수)
    if (unfound.length > 0 && Math.random() < (1 - conf.accuracy) * 0.1) {
      const ms = conf.reactionMs[0];
      botT = setTimeout(() => {
        if (phase !== 'turn' || turn !== 'bot') return;
        declareGyul('bot');
      }, ms);
      return;
    }
    if (!willFind) {
      // 패스 (시간초과까지 기다리지 않고 9~10초쯤 패스)
      const ms = conf.reactionMs[1] + 500;
      botT = setTimeout(() => {
        if (phase !== 'turn' || turn !== 'bot') return;
        if (tickT) clearInterval(tickT);
        showToast('봇 패스', 'neutral');
        nextTurn();
      }, ms);
      return;
    }
    const [lo, hi] = conf.reactionMs;
    const reaction = Math.floor(lo + Math.random() * (hi - lo));
    botT = setTimeout(() => {
      if (phase !== 'turn' || turn !== 'bot') return;
      if (tickT) clearInterval(tickT);
      phase = 'declared';
      timeLeft = DECLARE_SEC;
      runTimer();
      showToast('봇 합! 외침', 'neutral');
      // 1.5~3초 후 답 제출
      const submitMs = 1500 + Math.random() * 1500;
      botT = setTimeout(() => {
        if (phase !== 'declared' || turn !== 'bot') return;
        const all2 = allHaps(board);
        const unfound2 = all2.filter((h) => !foundHaps.has(hapKey(h)));
        let pickIdx: [number, number, number] | null = null;
        if (unfound2.length > 0 && Math.random() < conf.accuracy) {
          pickIdx = unfound2[Math.floor(Math.random() * unfound2.length)];
        } else {
          // 무작위 3장 (오답 또는 이미 찾은 합)
          const idxs = [...Array(board.length).keys()];
          for (let i = idxs.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [idxs[i], idxs[j]] = [idxs[j], idxs[i]];
          }
          pickIdx = [idxs[0], idxs[1], idxs[2]];
        }
        highlight = pickIdx;
        setTimeout(() => {
          const [a, b, c] = pickIdx!;
          const ok = isHap(board[a], board[b], board[c]);
          highlight = [];
          settleAnswer(ok, [a, b, c]);
        }, 600);
      }, submitMs);
    }, reaction);
  }

  function reset() {
    if (tickT) clearInterval(tickT);
    if (botT) clearTimeout(botT);
    phase = 'idle';
  }

  onMount(() => {});
  onDestroy(() => {
    if (tickT) clearInterval(tickT);
    if (botT) clearTimeout(botT);
    if (toastT) clearTimeout(toastT);
  });

  // 표시 헬퍼
  const SHAPES = ['원', '삼각', '사각'] as const;
  const FG_COLORS = ['#e63946', '#ffd166', '#1e88e5'];
  const FG_NAMES = ['빨강', '노랑', '파랑'];
  const BG_FILLS = ['#111418', '#9aa3ad', '#f6f4ec'];
  const BG_NAMES = ['검정', '회색', '하양'];

  $: timeWarn = timeLeft <= 3;
  $: roundsDone = TOTAL_TURNS - turnsRemaining;
</script>

<div class="hap-game">
  {#if phase === 'idle'}
    <div class="start">
      <h3>봇 대전 시작</h3>
      <p class="hint">10초마다 한 명씩 "합!" 찾기 — 10턴 동안 점수 높은 쪽 승</p>
      <div class="diff">
        <span>난이도</span>
        {#each BOT_DIFFICULTY as bd, i}
          <button class:active={difficulty === i} on:click={() => (difficulty = i)}>{bd.name}</button>
        {/each}
      </div>
      <button class="primary" on:click={start}>게임 시작</button>
      <details class="rules">
        <summary>룰</summary>
        <ul>
          <li>카드 속성: <strong>모양 (원·삼각·사각)</strong>, <strong>도형색 (빨·노·파)</strong>, <strong>배경색 (검·회·백)</strong> — 27장</li>
          <li>보드에 9장 노출 (1~9번)</li>
          <li>턴마다 10초 안에 두 가지 외침 가능:
            <ul>
              <li>🟥 <strong>합!</strong> — 3장이 각 속성마다 모두 같거나 모두 다른 조합 → 5초 안에 3장 선택. 정답 +1, 오답 −1, 정답이면 3장 사라지고 새로 보충</li>
              <li>🟦 <strong>결!</strong> — 9장 안에 합이 더 이상 없다고 선언. 정답 +3, 오답 −1 (다른 한 합 표시), 정답이면 9장 새로 깔림</li>
            </ul>
          </li>
          <li>총 10턴 (각 5턴) 후 점수 높은 쪽 승</li>
        </ul>
      </details>
    </div>
  {:else}
    <div class="topbar">
      <div class="score me" class:active={turn === 'me' && phase !== 'done'}>
        <div class="lbl">나</div>
        <div class="val">{scoreMe}</div>
      </div>
      <div class="middle">
        <div class="round">{roundsDone}/{TOTAL_TURNS} 턴 · 찾은 합 {foundHaps.size}</div>
        <div class="phase">
          {#if phase === 'turn'}
            {turn === 'me' ? '내 차례' : '봇 차례'}
          {:else if phase === 'declared'}
            ⚡ {turn === 'me' ? '내가' : '봇이'} 합! 외침
          {:else if phase === 'between'}
            …
          {:else if phase === 'done'}
            게임 종료
          {/if}
        </div>
        {#if phase === 'turn' || phase === 'declared'}
          <div class="timer" class:warn={timeWarn}>{timeLeft}초</div>
        {/if}
      </div>
      <div class="score bot" class:active={turn === 'bot' && phase !== 'done'}>
        <div class="lbl">봇 ({BOT_DIFFICULTY[difficulty].name})</div>
        <div class="val">{scoreBot}</div>
      </div>
    </div>

    {#if toast}
      <div class="toast {toast.tone}">{toast.text}</div>
    {/if}

    <div class="play-area">
    <div class="board">
      {#each board as card, i (card.id)}
        {@const isSel = selected.includes(i)}
        {@const isHi = highlight.includes(i) || (lastResult && lastResult.cards.includes(i))}
        {@const tone = lastResult && lastResult.cards.includes(i) ? (lastResult.ok ? 'ok' : 'no') : ''}
        <button
          class="card"
          class:sel={isSel}
          class:hi={isHi}
          class:dim={turn === 'bot' || phase !== 'declared'}
          class:ok={tone === 'ok'}
          class:no={tone === 'no'}
          style="background: {BG_FILLS[card.bg]}; color: {card.bg === 2 ? '#333' : '#fff'};"
          on:click={() => onCardClick(i)}
          disabled={turn !== 'me' || phase !== 'declared'}
        >
          <span class="num">{i + 1}</span>
          <svg class="symbol" viewBox="-50 -50 100 100" preserveAspectRatio="xMidYMid meet">
            {#if card.shape === 0}
              <circle cx="0" cy="0" r="35" fill={FG_COLORS[card.fg]} />
            {:else if card.shape === 1}
              <polygon points="0,-38 33,22 -33,22" fill={FG_COLORS[card.fg]} stroke-linejoin="round" />
            {:else}
              <rect x="-32" y="-32" width="64" height="64" rx="4" fill={FG_COLORS[card.fg]} />
            {/if}
          </svg>
        </button>
      {/each}
    </div>

    <aside class="found-panel">
      <h4>찾은 합 <span class="cnt">{foundHaps.size}</span></h4>
      {#if foundHaps.size === 0}
        <p class="empty">아직 없음</p>
      {:else}
        <ul>
          {#each [...foundHaps] as key, i}
            {@const idxs = key.split(',').map(Number)}
            <li>
              <span class="idx">#{i + 1}</span>
              {#each idxs as ix}
                {@const c = board[ix]}
                {#if c}
                  <span class="mini" style="background: {BG_FILLS[c.bg]}; color: {c.bg === 2 ? '#333' : '#fff'};">
                    <span class="mn">{ix + 1}</span>
                    <svg viewBox="-50 -50 100 100" preserveAspectRatio="xMidYMid meet">
                      {#if c.shape === 0}
                        <circle cx="0" cy="0" r="35" fill={FG_COLORS[c.fg]} />
                      {:else if c.shape === 1}
                        <polygon points="0,-38 33,22 -33,22" fill={FG_COLORS[c.fg]} />
                      {:else}
                        <rect x="-32" y="-32" width="64" height="64" rx="4" fill={FG_COLORS[c.fg]} />
                      {/if}
                    </svg>
                  </span>
                {:else}
                  <span class="mini missing">{ix + 1}</span>
                {/if}
              {/each}
            </li>
          {/each}
        </ul>
      {/if}
    </aside>
    </div>

    <div class="controls">
      {#if phase === 'turn' && turn === 'me'}
        <button class="hap-btn" on:click={declareHap}>합! 외치기</button>
        <button class="gyul-btn" on:click={() => declareGyul('me')}>결! (합 없음)</button>
      {:else if phase === 'declared' && turn === 'me'}
        <div class="prompt">3장 선택 ({selected.length}/3)</div>
      {:else if phase === 'turn' && turn === 'bot'}
        <div class="prompt">봇이 생각 중…</div>
      {:else if phase === 'between'}
        <div class="prompt">…</div>
      {/if}
    </div>

    {#if phase === 'done'}
      <div class="result">
        <h3>
          {scoreMe > scoreBot ? '🏆 승리!' : scoreMe < scoreBot ? '🤖 봇 승리' : '🤝 무승부'}
        </h3>
        <p>나 {scoreMe} : {scoreBot} 봇</p>
        <div class="diff">
          {#each BOT_DIFFICULTY as bd, i}
            <button class:active={difficulty === i} on:click={() => (difficulty = i)}>{bd.name}</button>
          {/each}
        </div>
        <button class="primary" on:click={start}>다시</button>
        <button on:click={reset}>처음으로</button>
      </div>
    {/if}
  {/if}
</div>

<style>
  .hap-game { max-width: 720px; margin: 0 auto; }
  .start, .result {
    text-align: center;
    padding: 30px 24px;
    background: rgba(255,255,255,0.04);
    border-radius: 14px;
  }
  .start h3, .result h3 { margin: 0 0 8px; }
  .start p, .result p { color: #c0c8d2; margin: 0 0 16px; }
  .start .hint { font-size: 13px; }
  .diff { display: inline-flex; gap: 4px; margin: 12px 0 16px; align-items: center; }
  .diff span { font-size: 12px; color: #8895a3; margin-right: 6px; }
  .diff button {
    background: rgba(255,255,255,0.06);
    color: #c0c8d2;
    border: 1px solid rgba(255,255,255,0.1);
    border-radius: 8px;
    padding: 6px 14px;
    cursor: pointer;
    font-size: 13px;
  }
  .diff button.active { background: #ff8a00; border-color: #ff8a00; color: #0a0d11; }
  .start .primary, .result .primary {
    background: #ff8a00; color: #0a0d11;
    border: none; border-radius: 10px;
    padding: 12px 28px; font-size: 15px; font-weight: 700; cursor: pointer;
    margin: 0 4px;
  }
  .result button {
    background: rgba(255,255,255,0.08);
    color: #e8edf3; border: 1px solid rgba(255,255,255,0.12);
    border-radius: 10px; padding: 10px 20px; cursor: pointer;
  }

  .topbar {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    gap: 12px;
    padding: 14px;
    background: rgba(255,255,255,0.04);
    border-radius: 12px;
    margin-bottom: 14px;
    align-items: center;
  }
  .score {
    padding: 8px 14px;
    border-radius: 10px;
    background: rgba(255,255,255,0.04);
    border: 2px solid transparent;
    transition: border-color 0.2s, background 0.2s;
  }
  .score.me { text-align: left; }
  .score.bot { text-align: right; }
  .score.active { border-color: #ff8a00; background: rgba(255,138,0,0.1); }
  .score .lbl { font-size: 11px; color: #8895a3; }
  .score .val { font-size: 28px; font-weight: 800; font-variant-numeric: tabular-nums; color: #ffd166; }

  .middle { text-align: center; }
  .round { font-size: 11px; color: #8895a3; }
  .phase { font-size: 14px; font-weight: 600; margin: 2px 0; color: #e8edf3; }
  .timer {
    font-size: 22px; font-weight: 800; color: #ffd166;
    font-variant-numeric: tabular-nums;
  }
  .timer.warn { color: #ff6b6b; animation: pulse 0.5s infinite; }
  @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.4; } }

  .toast {
    position: fixed;
    top: 80px; left: 50%;
    transform: translateX(-50%);
    padding: 10px 22px;
    border-radius: 10px;
    font-weight: 700;
    z-index: 50;
    pointer-events: none;
    animation: pop 0.25s ease;
  }
  .toast.good { background: rgba(62,207,142,0.95); color: #0a0d11; }
  .toast.bad { background: rgba(232,69,69,0.95); color: #fff; }
  .toast.neutral { background: rgba(255,209,102,0.95); color: #0a0d11; }
  @keyframes pop {
    0% { transform: translateX(-50%) scale(0.7); opacity: 0; }
    100% { transform: translateX(-50%) scale(1); opacity: 1; }
  }

  .play-area {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 200px;
    gap: 14px;
    align-items: start;
  }
  .board {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 10px;
  }
  .found-panel {
    background: rgba(255,255,255,0.04);
    border-radius: 12px;
    padding: 12px 14px;
    max-height: 480px;
    overflow-y: auto;
  }
  .found-panel h4 {
    margin: 0 0 10px;
    font-size: 13px;
    color: #c0c8d2;
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .found-panel h4 .cnt {
    background: #ff8a00;
    color: #0a0d11;
    font-size: 11px;
    padding: 1px 8px;
    border-radius: 999px;
    font-weight: 700;
  }
  .found-panel .empty { color: #6c7886; font-size: 12px; margin: 0; }
  .found-panel ul { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 6px; }
  .found-panel li {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px;
    background: rgba(255,255,255,0.03);
    border-radius: 8px;
  }
  .found-panel .idx { font-size: 11px; color: #8895a3; min-width: 24px; }
  .found-panel .mini {
    width: 36px;
    height: 50px;
    border-radius: 4px;
    border: 1px solid rgba(0,0,0,0.4);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    position: relative;
    overflow: hidden;
  }
  .found-panel .mini .mn {
    position: absolute; top: 1px; left: 3px; font-size: 9px; font-weight: 700; opacity: 0.8;
  }
  .found-panel .mini svg { width: 65%; height: 70%; padding-top: 28%; }
  .found-panel .mini.missing { background: rgba(255,255,255,0.05); color: #6c7886; }

  @media (max-width: 720px) {
    .play-area { grid-template-columns: 1fr; }
    .found-panel { max-height: 200px; }
    .found-panel ul { flex-direction: row; flex-wrap: wrap; }
  }
  .card {
    aspect-ratio: 1 / 1;
    border: 3px solid rgba(0,0,0,0.4);
    border-radius: 10px;
    padding: 0;
    cursor: pointer;
    position: relative;
    transition: transform 0.1s, border-color 0.12s, box-shadow 0.12s;
    overflow: hidden;
  }
  .card:not(:disabled):hover { transform: translateY(-2px); border-color: #ff8a00; }
  .card.sel { border-color: #ff8a00; box-shadow: 0 0 0 3px rgba(255,138,0,0.45); }
  .card.hi { border-color: #ffd166; box-shadow: 0 0 0 3px rgba(255,209,102,0.45); }
  .card.ok { border-color: #3ecf8e; box-shadow: 0 0 0 4px rgba(62,207,142,0.55); }
  .card.no { border-color: #e84545; box-shadow: 0 0 0 4px rgba(232,69,69,0.55); }
  .card.dim:disabled { cursor: default; }
  .card .num {
    position: absolute; top: 4px; left: 8px;
    font-size: 12px; font-weight: 800; opacity: 0.7;
  }
  .card .symbol { width: 70%; height: 70%; display: block; margin: auto; padding-top: 15%; }

  .controls {
    margin-top: 14px;
    text-align: center;
    min-height: 50px;
  }
  .hap-btn {
    background: linear-gradient(135deg, #ff6b6b, #e31837);
    color: #fff;
    border: none;
    border-radius: 12px;
    padding: 14px 40px;
    font-size: 18px;
    font-weight: 800;
    cursor: pointer;
    box-shadow: 0 4px 14px rgba(227,24,55,0.4);
    transition: transform 0.1s;
  }
  .hap-btn:hover { transform: translateY(-2px); }
  .gyul-btn {
    background: linear-gradient(135deg, #66b3ff, #1e60c4);
    color: #fff;
    border: none;
    border-radius: 12px;
    padding: 14px 28px;
    font-size: 16px;
    font-weight: 800;
    cursor: pointer;
    margin-left: 8px;
    box-shadow: 0 4px 14px rgba(102,179,255,0.35);
    transition: transform 0.1s;
  }
  .gyul-btn:hover { transform: translateY(-2px); }
  .prompt { color: #c0c8d2; font-size: 14px; padding: 14px 0; }

  @media (max-width: 480px) {
    .topbar { grid-template-columns: 1fr 1fr 1fr; gap: 6px; padding: 10px; }
    .score { padding: 6px 8px; }
    .score .val { font-size: 22px; }
    .timer { font-size: 18px; }
    .hap-btn { padding: 12px 30px; font-size: 16px; }
  }
</style>
