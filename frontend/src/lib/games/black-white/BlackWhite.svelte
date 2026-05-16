<script lang="ts">
  import { onDestroy } from 'svelte';
  import type { GameWs, Player, WsMsg } from '$lib/ws';
  import { sndClick, sndDeclare, sndCorrect, sndWrong, sndEnd } from '$lib/sound';

  export let ws: GameWs;
  export let you: string;
  export let players: Player[];
  export const capacity: number = 2;

  type Round = {
    n: number;
    /** playerId → tile selected (locally only knows own until reveal) */
    selections: Record<string, number | null>;
    /** playerId → revealed tile (after reveal phase) */
    reveals: Record<string, number>;
    /** when both selected, set true */
    done: boolean;
    winner: string | null;
  };

  let myTiles: number[] = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  // 상대별 사용한 타일 트래킹 (UI 표시용)
  let usedByPlayer: Record<string, number[]> = {};
  let myWins = 0;
  let oppWins = 0;
  let draws = 0;
  let roundNum = 1;
  let phase: 'wait' | 'pick' | 'reveal' | 'done' = 'wait';
  let mySelection: number | null = null; // 내가 골랐지만 아직 reveal 전
  let myCommitted = false;
  let oppCommitted = false;
  let lastRound: { mine: number; opp: number; winner: string | null } | null = null;
  let toast: { text: string; tone: 'good' | 'bad' | 'neutral' } | null = null;
  let toastT: ReturnType<typeof setTimeout> | null = null;

  $: opp = players.find((p) => p.id !== you);
  $: ready = players.length >= 2;

  $: if (ready && phase === 'wait') {
    phase = 'pick';
    showToast('1라운드 — 타일 선택', 'neutral');
  }

  function showToast(text: string, tone: 'good' | 'bad' | 'neutral') {
    toast = { text, tone };
    if (toastT) clearTimeout(toastT);
    toastT = setTimeout(() => (toast = null), 1800);
  }

  function selectTile(t: number) {
    if (phase !== 'pick' || mySelection !== null) return;
    mySelection = t;
    myCommitted = true;
    sndClick();
    ws.send({ type: 'bw_commit', round: roundNum });
    if (oppCommitted) revealMine();
  }

  function revealMine() {
    if (mySelection === null) return;
    ws.send({ type: 'bw_reveal', round: roundNum, tile: mySelection });
  }

  let oppReveal: number | null = null;
  let myRevealed = false;

  function applyRound() {
    if (mySelection === null || oppReveal === null) return;
    const me = mySelection;
    const op = oppReveal;
    const mine = me;
    const oppTile = op;
    let winner: string | null = null;
    if (mine > oppTile) {
      winner = you;
      myWins += 1;
      sndCorrect();
    } else if (mine < oppTile) {
      winner = opp?.id ?? null;
      oppWins += 1;
      sndWrong();
    } else {
      draws += 1;
      sndDeclare();
    }
    lastRound = { mine, opp: oppTile, winner };
    phase = 'reveal';

    // Update used tiles
    myTiles = myTiles.filter((t) => t !== mine);
    if (opp) {
      usedByPlayer = {
        ...usedByPlayer,
        [opp.id]: [...(usedByPlayer[opp.id] ?? []), oppTile]
      };
    }

    showToast(
      winner === you ? `R${roundNum} 승! +1` : winner === null ? `R${roundNum} 무승부` : `R${roundNum} 패`,
      winner === you ? 'good' : winner === null ? 'neutral' : 'bad'
    );

    setTimeout(() => {
      // 다음 라운드
      mySelection = null;
      myCommitted = false;
      oppCommitted = false;
      oppReveal = null;
      myRevealed = false;
      lastRound = null;
      roundNum += 1;
      if (roundNum > 9) {
        phase = 'done';
        setTimeout(() => sndEnd(), 200);
      } else {
        phase = 'pick';
      }
    }, 2200);
  }

  function handleMsg(msg: WsMsg) {
    if (!msg.from || msg.from === you) return;
    if (msg.type === 'bw_commit') {
      oppCommitted = true;
      if (myCommitted) revealMine();
    } else if (msg.type === 'bw_reveal') {
      oppReveal = msg.tile;
      // 내 reveal도 보냈고 상대 reveal도 받았으면 적용
      if (mySelection !== null) {
        applyRound();
      }
    } else if (msg.type === 'bw_restart') {
      restart(true);
    }
  }

  // 메시지 구독
  const unsub = ws.messages.subscribe((arr) => {
    if (arr.length === 0) return;
    const last = arr[arr.length - 1];
    handleMsg(last);
  });
  onDestroy(() => {
    unsub();
    if (toastT) clearTimeout(toastT);
  });

  function restart(fromOpponent = false) {
    myTiles = [0, 1, 2, 3, 4, 5, 6, 7, 8];
    usedByPlayer = {};
    myWins = 0;
    oppWins = 0;
    draws = 0;
    roundNum = 1;
    mySelection = null;
    myCommitted = false;
    oppCommitted = false;
    oppReveal = null;
    myRevealed = false;
    lastRound = null;
    phase = ready ? 'pick' : 'wait';
    if (!fromOpponent) ws.send({ type: 'bw_restart' });
    showToast('새 게임', 'neutral');
  }
</script>

<div class="bw">
  {#if !ready}
    <div class="waiting">
      <div class="spin">⌛</div>
      <p>상대 입장을 기다리는 중…</p>
      <p class="hint">방 코드를 친구에게 공유하세요. 2명이 입장하면 자동 시작.</p>
    </div>
  {:else}
    <div class="topbar">
      <div class="side me" class:active={phase === 'pick' && !myCommitted}>
        <div class="lbl">나</div>
        <div class="val">{myWins}</div>
      </div>
      <div class="middle">
        <div class="round">{roundNum > 9 ? 9 : roundNum} / 9</div>
        <div class="phase">
          {#if phase === 'pick'}
            {myCommitted && oppCommitted
              ? '공개 중…'
              : myCommitted
              ? '상대 선택 대기'
              : oppCommitted
              ? '상대가 골랐다! 내 차례'
              : '서로 타일 선택'}
          {:else if phase === 'reveal' && lastRound}
            결과
          {:else if phase === 'done'}
            게임 종료
          {/if}
        </div>
        <div class="draw">무 {draws}</div>
      </div>
      <div class="side opp" class:active={phase === 'pick' && !oppCommitted}>
        <div class="lbl">{opp?.name ?? '상대'}</div>
        <div class="val">{oppWins}</div>
      </div>
    </div>

    {#if toast}
      <div class="toast {toast.tone}">{toast.text}</div>
    {/if}

    <div class="reveal-row">
      <div class="reveal me">
        {#if mySelection !== null && (phase === 'reveal' || (myCommitted && oppCommitted))}
          <div class="big-tile shown" class:black={mySelection % 2 === 0} class:white={mySelection % 2 !== 0}>
            {mySelection}
          </div>
        {:else if myCommitted}
          <div class="big-tile back">?</div>
        {:else}
          <div class="big-tile empty">—</div>
        {/if}
      </div>
      <div class="vs">VS</div>
      <div class="reveal opp">
        {#if lastRound && phase === 'reveal'}
          <div class="big-tile shown" class:black={lastRound.opp % 2 === 0} class:white={lastRound.opp % 2 !== 0}>
            {lastRound.opp}
          </div>
        {:else if oppCommitted}
          <div class="big-tile back">?</div>
        {:else}
          <div class="big-tile empty">—</div>
        {/if}
      </div>
    </div>

    {#if opp && (usedByPlayer[opp.id]?.length ?? 0) > 0}
      <div class="opp-used">
        <span class="lbl">상대 사용:</span>
        {#each (usedByPlayer[opp.id] ?? []).slice().sort((a, b) => a - b) as t}
          <span class="used-tile" class:black={t % 2 === 0} class:white={t % 2 !== 0}>{t}</span>
        {/each}
      </div>
    {/if}

    <div class="my-tiles">
      <div class="lbl">내 타일</div>
      <div class="tiles">
        {#each [0,1,2,3,4,5,6,7,8] as t}
          {@const have = myTiles.includes(t)}
          {@const isMine = mySelection === t}
          <button
            class="tile"
            class:black={t % 2 === 0}
            class:white={t % 2 !== 0}
            class:gone={!have}
            class:picked={isMine}
            disabled={!have || phase !== 'pick' || mySelection !== null}
            on:click={() => selectTile(t)}
          >
            {t}
          </button>
        {/each}
      </div>
    </div>

    {#if phase === 'done'}
      <div class="result">
        <h3>
          {myWins > oppWins ? '🏆 승리!' : myWins < oppWins ? '😔 패배' : '🤝 무승부'}
        </h3>
        <p>나 {myWins} : {oppWins} {opp?.name ?? '상대'} (무 {draws})</p>
        <button class="primary" on:click={() => restart()}>다시 하기</button>
      </div>
    {/if}

    <details class="rules">
      <summary>룰</summary>
      <ul>
        <li>각자 0~8 숫자 타일 9장</li>
        <li>매 라운드 1장씩 동시 공개 — 큰 숫자 승, 같으면 무승부</li>
        <li>사용한 타일은 재사용 불가</li>
        <li>짝수(0·2·4·6·8) 검정, 홀수(1·3·5·7) 흰색</li>
        <li>9라운드 후 더 많이 이긴 쪽 승</li>
      </ul>
    </details>
  {/if}
</div>

<style>
  .bw { max-width: 600px; margin: 0 auto; }
  .waiting {
    text-align: center;
    padding: 60px 20px;
    background: rgba(255,255,255,0.04);
    border-radius: 14px;
  }
  .waiting .spin { font-size: 36px; animation: spin 2s linear infinite; }
  .waiting .hint { font-size: 12px; color: #8895a3; }
  @keyframes spin { from { transform: rotate(0); } to { transform: rotate(360deg); } }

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
  .side {
    padding: 8px 14px;
    border-radius: 10px;
    background: rgba(255,255,255,0.04);
    border: 2px solid transparent;
  }
  .side.me { text-align: left; }
  .side.opp { text-align: right; }
  .side.active { border-color: #ffd166; background: rgba(255,209,102,0.1); }
  .side .lbl { font-size: 11px; color: #8895a3; }
  .side .val { font-size: 28px; font-weight: 800; color: #e8edf3; font-variant-numeric: tabular-nums; }

  .middle { text-align: center; }
  .round { font-size: 11px; color: #8895a3; }
  .phase { font-size: 13px; font-weight: 600; margin: 2px 0; color: #e8edf3; }
  .draw { font-size: 11px; color: #8895a3; }

  .toast {
    position: fixed;
    top: 80px; left: 50%;
    transform: translateX(-50%);
    padding: 10px 20px;
    border-radius: 10px;
    font-weight: 700;
    z-index: 50;
    animation: pop 0.25s ease;
  }
  .toast.good { background: rgba(62,207,142,0.95); color: #0a0d11; }
  .toast.bad { background: rgba(232,69,69,0.95); color: #fff; }
  .toast.neutral { background: rgba(255,209,102,0.95); color: #0a0d11; }
  @keyframes pop {
    0% { transform: translateX(-50%) scale(0.7); opacity: 0; }
    100% { transform: translateX(-50%) scale(1); opacity: 1; }
  }

  .reveal-row {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    gap: 16px;
    padding: 24px 12px;
    background: rgba(255,255,255,0.03);
    border-radius: 14px;
    margin-bottom: 14px;
  }
  .reveal { display: flex; justify-content: center; }
  .vs { color: #8895a3; font-weight: 800; letter-spacing: 2px; }
  .big-tile {
    width: 88px; height: 110px;
    border-radius: 14px;
    display: flex; align-items: center; justify-content: center;
    font-size: 56px; font-weight: 900;
    box-shadow: 0 4px 14px rgba(0,0,0,0.4);
  }
  .big-tile.black { background: #15181d; color: #fff; border: 2px solid #2a2e35; }
  .big-tile.white { background: #f0ece2; color: #15181d; border: 2px solid #d6cfb8; }
  .big-tile.back {
    background: linear-gradient(135deg, #4a3aa0, #2a1f70);
    color: #fff;
    border: 2px solid #6c5fc0;
  }
  .big-tile.empty {
    background: rgba(255,255,255,0.03);
    color: #4a525d;
    border: 2px dashed rgba(255,255,255,0.1);
    box-shadow: none;
  }
  .big-tile.shown { animation: flip 0.4s ease; }
  @keyframes flip {
    0% { transform: rotateY(180deg); }
    100% { transform: rotateY(0); }
  }

  .opp-used {
    display: flex; align-items: center; gap: 6px; flex-wrap: wrap;
    padding: 8px 12px;
    background: rgba(255,255,255,0.02);
    border-radius: 10px;
    margin-bottom: 12px;
    font-size: 12px;
  }
  .opp-used .lbl { color: #8895a3; margin-right: 4px; }
  .used-tile {
    display: inline-flex;
    width: 26px; height: 26px;
    border-radius: 6px;
    align-items: center; justify-content: center;
    font-weight: 700; font-size: 13px;
  }
  .used-tile.black { background: #15181d; color: #fff; border: 1px solid #2a2e35; }
  .used-tile.white { background: #f0ece2; color: #15181d; border: 1px solid #d6cfb8; }

  .my-tiles {
    background: rgba(255,255,255,0.04);
    border-radius: 12px;
    padding: 12px;
    margin-bottom: 14px;
  }
  .my-tiles .lbl { font-size: 11px; color: #8895a3; margin-bottom: 6px; }
  .tiles {
    display: grid;
    grid-template-columns: repeat(9, 1fr);
    gap: 6px;
  }
  .tile {
    aspect-ratio: 0.75 / 1;
    border-radius: 8px;
    border: 2px solid transparent;
    font-size: 22px;
    font-weight: 800;
    cursor: pointer;
    transition: transform 0.1s, opacity 0.1s, border-color 0.1s;
  }
  .tile.black { background: #15181d; color: #fff; border-color: #2a2e35; }
  .tile.white { background: #f0ece2; color: #15181d; border-color: #d6cfb8; }
  .tile:hover:not(:disabled) { transform: translateY(-3px); }
  .tile.gone {
    opacity: 0.18;
    cursor: not-allowed;
    transform: scale(0.85);
  }
  .tile.picked { border-color: #ffd166; box-shadow: 0 0 0 3px rgba(255,209,102,0.3); }
  .tile:disabled { cursor: not-allowed; }

  .result {
    text-align: center;
    padding: 22px 16px;
    background: rgba(255,255,255,0.05);
    border-radius: 14px;
    margin-bottom: 14px;
  }
  .result h3 { margin: 0 0 6px; font-size: 24px; }
  .result p { margin: 0 0 12px; color: #c0c8d2; }
  .primary {
    background: #ffd166; color: #0a0d11;
    border: none; border-radius: 10px;
    padding: 10px 24px; font-weight: 700; cursor: pointer;
  }

  .rules {
    background: rgba(255,255,255,0.03);
    border-radius: 10px;
    padding: 10px 14px;
    font-size: 13px;
    color: #c0c8d2;
  }
  .rules summary { cursor: pointer; color: #8895a3; }
  .rules ul { margin: 8px 0 0 18px; padding: 0; }

  @media (max-width: 480px) {
    .big-tile { width: 70px; height: 88px; font-size: 44px; }
    .tiles { gap: 4px; }
    .tile { font-size: 18px; }
  }
</style>
