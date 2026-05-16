<script lang="ts">
  import { page } from '$app/stores';
  import { goto } from '$app/navigation';
  import { onMount, onDestroy } from 'svelte';
  import { gameById } from '$lib/games';
  import SetGame from '$lib/games/set/Set.svelte';
  import SetMulti from '$lib/games/set/SetMulti.svelte';
  import BlackWhite from '$lib/games/black-white/BlackWhite.svelte';
  import Dobutsu from '$lib/games/dobutsu/Dobutsu.svelte';
  import IndianPoker from '$lib/games/indian-poker/IndianPoker.svelte';
  import Openpath from '$lib/games/openpath/Openpath.svelte';
  import Rps from '$lib/games/rps/Rps.svelte';
  import NumGuess from '$lib/games/numguess/NumGuess.svelte';
  import Quattro from '$lib/games/quattro/Quattro.svelte';
  import Smt from '$lib/games/smt/Smt.svelte';
  import { createBotWs } from '$lib/botWs';
  import { getBotStrategy, supportsDifficulty, type Difficulty } from '$lib/bots';

  $: meta = gameById($page.params.game);
  // 솔로 탭에 들어갈 때마다 새로운 botWs 생성
  let soloWs: ReturnType<typeof createBotWs> | null = null;
  let difficulty: Difficulty = 'medium';
  let soloKey = 0; // 다시 시작 시 컴포넌트 강제 재마운트
  $: if (meta && modeTab === 'solo' && meta.id !== 'set') {
    if (!soloWs) {
      const strat = getBotStrategy(meta.id, difficulty);
      if (strat) soloWs = createBotWs(meta.id, strat);
    }
  }
  $: if (modeTab === 'multi' && soloWs) {
    soloWs.close();
    soloWs = null;
  }
  function restartSolo() {
    if (soloWs) { soloWs.close(); soloWs = null; }
    soloKey += 1;
    if (meta) {
      const strat = getBotStrategy(meta.id, difficulty);
      if (strat) soloWs = createBotWs(meta.id, strat);
    }
  }

  let creating = false;
  let createError = '';
  let joinId = '';
  let rooms: { id: string; game: string; capacity: number; players: { id: string; name: string }[] }[] = [];
  let loadingRooms = true;
  let pollT: ReturnType<typeof setInterval> | null = null;
  let modeTab: 'solo' | 'multi' = 'solo';

  async function loadRooms() {
    if (!meta || meta.mode === 'solo') return;
    try {
      const r = await fetch(`/api/rooms?game=${meta.id}`);
      if (r.ok) rooms = await r.json();
    } catch {/* offline ok */}
    loadingRooms = false;
  }

  $: if (meta && meta.mode !== 'solo') {
    loadRooms();
  }

  onMount(() => {
    pollT = setInterval(() => loadRooms(), 4000);
  });
  onDestroy(() => {
    if (pollT) clearInterval(pollT);
  });

  async function createRoom() {
    if (!meta) return;
    creating = true;
    createError = '';
    try {
      const r = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ game: meta.id, capacity: meta.maxPlayers })
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const room = await r.json();
      goto(`/room/${room.id}`);
    } catch (e: any) {
      createError = e?.message ?? '방을 만들 수 없어요';
    } finally {
      creating = false;
    }
  }

  function joinRoom() {
    const id = joinId.trim();
    if (id) goto(`/room/${id}`);
  }
</script>

<svelte:head>
  {#if meta}
    <title>{meta.name} — Ps 지니어스 두뇌 게임</title>
    <meta name="description" content={meta.desc} />
    <link rel="canonical" href={`https://aaa.zam.kr/play/${meta.id}`} />
    <meta property="og:title" content={`${meta.name} — Ps 지니어스`} />
    <meta property="og:description" content={meta.desc} />
    <meta property="og:url" content={`https://aaa.zam.kr/play/${meta.id}`} />
  {/if}
</svelte:head>

<main>
  <a class="back" href="/">← 게임 목록</a>

  {#if !meta}
    <div class="error">
      <h2>알 수 없는 게임</h2>
      <p>"{$page.params.game}" 라는 게임은 없어요.</p>
    </div>
  {:else}
    <header class="game-header" style="--accent: {meta.accent}">
      <div class="emoji">{meta.emoji}</div>
      <h1>{meta.name}</h1>
      <p class="tagline">{meta.tagline}</p>
    </header>

    {#if meta.status === 'ready' && meta.mode === 'both'}
      <div class="tabs">
        <button class:active={modeTab === 'solo'} on:click={() => (modeTab = 'solo')}>🤖 솔로 (봇 대전)</button>
        <button class:active={modeTab === 'multi'} on:click={() => (modeTab = 'multi')}>👥 친구와 (멀티)</button>
      </div>
      {#if modeTab === 'solo'}
        {#if meta.id !== 'set'}
          <div class="diff-bar">
            {#if supportsDifficulty(meta.id)}
              <span class="lbl">난이도</span>
              {#each ['easy', 'medium', 'hard'] as d}
                <button
                  class="diff-btn"
                  class:active={difficulty === d}
                  on:click={() => { difficulty = d; restartSolo(); }}
                >
                  {d === 'easy' ? '쉬움' : d === 'medium' ? '보통' : '어려움'}
                </button>
              {/each}
            {/if}
            <button class="diff-btn restart" on:click={restartSolo}>↻ 새 판</button>
          </div>
        {/if}
        {#if meta.id === 'set'}
          <SetGame />
        {:else if soloWs}
          {#key soloKey}
          {#if meta.id === 'black-white'}
            <BlackWhite ws={soloWs} you="me" players={[{id:'me',name:'나',joined_at:1},{id:'bot',name:'봇',joined_at:2}]} />
          {:else if meta.id === 'dobutsu'}
            <Dobutsu ws={soloWs} you="me" players={[{id:'me',name:'나',joined_at:1},{id:'bot',name:'봇',joined_at:2}]} />
          {:else if meta.id === 'indian-poker'}
            <IndianPoker ws={soloWs} you="me" players={[{id:'me',name:'나',joined_at:1},{id:'bot',name:'봇',joined_at:2}]} />
          {:else if meta.id === 'openpath'}
            <Openpath ws={soloWs} you="me" players={[{id:'me',name:'나',joined_at:1},{id:'bot',name:'봇',joined_at:2}]} />
          {:else if meta.id === 'rps'}
            <Rps ws={soloWs} you="me" players={[{id:'me',name:'나',joined_at:1},{id:'bot',name:'봇',joined_at:2}]} />
          {:else if meta.id === 'numguess'}
            <NumGuess ws={soloWs} you="me" players={[{id:'me',name:'나',joined_at:1},{id:'bot',name:'봇',joined_at:2}]} />
          {:else if meta.id === 'quattro'}
            <Quattro ws={soloWs} you="me" players={[{id:'me',name:'나',joined_at:1},{id:'bot',name:'봇',joined_at:2}]} />
          {:else if meta.id === 'smt'}
            <Smt ws={soloWs} you="me" players={[{id:'me',name:'나',joined_at:1},{id:'bot',name:'봇',joined_at:2}]} />
          {/if}
          {/key}
        {/if}
      {:else}
        <section class="actions">
          <div class="multi-actions">
            <button class="play-btn" style="--accent: {meta.accent}" on:click={createRoom} disabled={creating}>
              {creating ? '만드는 중…' : '방 만들기'}
            </button>
            <div class="join">
              <input
                type="text"
                placeholder="입장 코드"
                bind:value={joinId}
                on:keydown={(e) => e.key === 'Enter' && joinRoom()}
                maxlength="10"
              />
              <button class="play-btn outline" on:click={joinRoom} disabled={!joinId.trim()}>참가</button>
            </div>
          </div>
          {#if createError}<p class="err">{createError}</p>{/if}
        </section>
        <section class="rooms">
          <h3>열린 방 <span class="cnt">{rooms.length}</span></h3>
          {#if loadingRooms}
            <p class="dim">불러오는 중…</p>
          {:else if rooms.length === 0}
            <p class="dim">현재 열린 방이 없어요. "방 만들기"로 새 방을 만들어 보세요.</p>
          {:else}
            <ul>
              {#each rooms as r}
                {@const full = r.players.length >= r.capacity}
                <li>
                  <a class="room-item" class:full href={full ? null : `/room/${r.id}`}>
                    <span class="code">#{r.id}</span>
                    <span class="meta">
                      <span class="cap">{r.players.length} / {r.capacity}</span>
                      {#if full}<span class="badge">가득참</span>{:else}<span class="badge open">참가 가능</span>{/if}
                    </span>
                  </a>
                </li>
              {/each}
            </ul>
          {/if}
        </section>
      {/if}
    {:else if meta.id === 'set' && meta.status === 'ready'}
      <SetGame />
    {:else if meta.status === 'ready' && meta.mode === 'multi'}
      <section class="rules">
        <h3>룰</h3>
        <p>{meta.desc}</p>
      </section>

      <section class="actions">
        <div class="multi-actions">
          <button class="play-btn" style="--accent: {meta.accent}" on:click={createRoom} disabled={creating}>
            {creating ? '만드는 중…' : '방 만들기'}
          </button>
          <div class="join">
            <input
              type="text"
              placeholder="입장 코드"
              bind:value={joinId}
              on:keydown={(e) => e.key === 'Enter' && joinRoom()}
              maxlength="10"
            />
            <button class="play-btn outline" on:click={joinRoom} disabled={!joinId.trim()}>참가</button>
          </div>
        </div>
        {#if createError}<p class="err">{createError}</p>{/if}
      </section>

      <section class="rooms">
        <h3>열린 방 <span class="cnt">{rooms.length}</span></h3>
        {#if loadingRooms}
          <p class="dim">불러오는 중…</p>
        {:else if rooms.length === 0}
          <p class="dim">현재 열린 방이 없어요. "방 만들기"로 새 방을 만들어 보세요.</p>
        {:else}
          <ul>
            {#each rooms as r}
              {@const full = r.players.length >= r.capacity}
              <li>
                <a class="room-item" class:full href={full ? null : `/room/${r.id}`}>
                  <span class="code">#{r.id}</span>
                  <span class="meta">
                    <span class="cap">{r.players.length} / {r.capacity}</span>
                    {#if full}<span class="badge">가득참</span>{:else}<span class="badge open">참가 가능</span>{/if}
                  </span>
                </a>
              </li>
            {/each}
          </ul>
        {/if}
      </section>
      <p class="hint">방 코드를 친구에게 공유하면 함께 플레이 가능</p>
    {:else}
      <section class="rules">
        <h3>룰</h3>
        <p>{meta.desc}</p>
      </section>
      <section class="actions">
        <div class="placeholder">
          <p>이 게임은 곧 추가됩니다 🛠️</p>
          <p class="hint">메인 메뉴에서 다른 게임을 선택해 주세요.</p>
        </div>
      </section>
    {/if}
  {/if}
</main>

<style>
  main { max-width: 820px; margin: 0 auto; padding: 20px 16px 60px; }
  .back { color: #8895a3; font-size: 13px; }
  .game-header {
    --accent: #ffd166;
    text-align: center; margin: 16px 0 20px;
    padding: 18px 16px;
    background: rgba(255,255,255,0.03);
    border-radius: 14px;
    border-top: 3px solid var(--accent);
  }
  .game-header .emoji { font-size: 44px; }
  .game-header h1 { margin: 4px 0 2px; color: var(--accent); font-size: 28px; }
  .tagline { margin: 0; color: #c0c8d2; font-size: 13px; }

  .rules {
    background: rgba(255,255,255,0.03);
    border-radius: 12px;
    padding: 16px 20px;
    margin-bottom: 20px;
  }
  .rules h3 { margin: 0 0 8px; color: #c0c8d2; font-size: 14px; }
  .rules p { margin: 0; color: #e8edf3; line-height: 1.6; }

  .tabs {
    display: flex;
    gap: 6px;
    margin-bottom: 14px;
    background: rgba(255,255,255,0.03);
    padding: 4px;
    border-radius: 10px;
  }
  .tabs button {
    flex: 1;
    background: transparent;
    color: #c0c8d2;
    border: none;
    border-radius: 8px;
    padding: 10px 12px;
    cursor: pointer;
    font-size: 14px;
    font-weight: 600;
    transition: background 0.1s;
  }
  .tabs button:hover { background: rgba(255,255,255,0.05); }
  .tabs button.active {
    background: rgba(255,138,0,0.2);
    color: #ffd166;
  }

  .diff-bar {
    display: flex;
    gap: 6px;
    align-items: center;
    background: rgba(255,255,255,0.03);
    padding: 8px 12px;
    border-radius: 10px;
    margin-bottom: 10px;
    flex-wrap: wrap;
  }
  .diff-bar .lbl { color: #8895a3; font-size: 12px; margin-right: 4px; }
  .diff-btn {
    background: rgba(255,255,255,0.06);
    color: #c0c8d2;
    border: 1px solid rgba(255,255,255,0.1);
    border-radius: 8px;
    padding: 6px 12px;
    cursor: pointer;
    font-size: 13px;
  }
  .diff-btn:hover { background: rgba(255,255,255,0.1); }
  .diff-btn.active {
    background: var(--accent, #ffd166);
    color: #0a0d11;
    border-color: var(--accent, #ffd166);
  }
  .diff-btn.restart { margin-left: auto; }

  .actions { text-align: center; margin-top: 20px; }
  .play-btn {
    --accent: #ffd166;
    background: var(--accent);
    color: #0a0d11;
    border: none;
    border-radius: 10px;
    padding: 12px 28px;
    font-size: 15px;
    font-weight: 700;
    cursor: pointer;
    transition: transform 0.1s, opacity 0.1s;
  }
  .play-btn:not(:disabled):hover { transform: translateY(-1px); }
  .play-btn:disabled { opacity: 0.4; cursor: not-allowed; }
  .play-btn.outline {
    background: transparent;
    color: var(--accent, #ffd166);
    border: 1px solid rgba(255,255,255,0.2);
  }
  .multi-actions {
    display: flex; gap: 14px; justify-content: center; align-items: center; flex-wrap: wrap;
    margin-bottom: 12px;
  }
  .join { display: flex; gap: 6px; }
  .join input {
    background: rgba(255,255,255,0.06);
    color: #e8edf3;
    border: 1px solid rgba(255,255,255,0.12);
    border-radius: 10px;
    padding: 10px 14px;
    width: 130px;
    font-size: 14px;
    text-align: center;
    letter-spacing: 1px;
    font-family: ui-monospace, 'Courier New', monospace;
  }
  .join input:focus { outline: none; border-color: var(--accent, #ffd166); }
  .err { color: #ff6b6b; font-size: 13px; margin: 8px 0; }
  .hint { color: #8895a3; font-size: 12px; margin-top: 14px; text-align: center; }

  .rooms {
    background: rgba(255,255,255,0.03);
    border-radius: 12px;
    padding: 14px 18px;
    margin-top: 18px;
  }
  .rooms h3 {
    margin: 0 0 10px;
    font-size: 14px;
    color: #c0c8d2;
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .rooms h3 .cnt {
    background: rgba(255,255,255,0.08);
    color: #8895a3;
    font-size: 11px;
    padding: 2px 8px;
    border-radius: 999px;
    font-weight: 500;
  }
  .rooms .dim { color: #8895a3; font-size: 13px; margin: 8px 0; }
  .rooms ul { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 6px; }
  .rooms li { margin: 0; }
  .room-item {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 10px 14px;
    background: rgba(255,255,255,0.05);
    border: 1px solid rgba(255,255,255,0.08);
    border-radius: 8px;
    color: inherit;
    text-decoration: none;
    transition: background 0.1s, border-color 0.1s;
  }
  .room-item:hover:not(.full) {
    background: rgba(255,255,255,0.1);
    border-color: var(--accent, #ffd166);
  }
  .room-item.full { opacity: 0.5; cursor: not-allowed; }
  .room-item .code { font-family: ui-monospace, monospace; font-weight: 700; color: #e8edf3; }
  .room-item .meta { display: flex; gap: 8px; align-items: center; font-size: 12px; }
  .room-item .cap { color: #c0c8d2; }
  .room-item .badge {
    background: rgba(255,107,107,0.15); color: #ff8e8e;
    padding: 2px 8px; border-radius: 999px; font-size: 11px;
  }
  .room-item .badge.open { background: rgba(62,207,142,0.15); color: #6ee5a5; }

  .placeholder {
    padding: 32px 20px;
    background: rgba(255,255,255,0.03);
    border: 1px dashed rgba(255,255,255,0.12);
    border-radius: 12px;
    color: #8895a3;
    text-align: center;
  }

  .error { text-align: center; padding: 60px 20px; }
</style>
