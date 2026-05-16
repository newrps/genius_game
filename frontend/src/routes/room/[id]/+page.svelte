<script lang="ts">
  import { page } from '$app/stores';
  import { onMount, onDestroy } from 'svelte';
  import { connectRoom, type GameWs } from '$lib/ws';
  import { gameById } from '$lib/games';
  import BlackWhite from '$lib/games/black-white/BlackWhite.svelte';
  import Dobutsu from '$lib/games/dobutsu/Dobutsu.svelte';
  import IndianPoker from '$lib/games/indian-poker/IndianPoker.svelte';
  import Openpath from '$lib/games/openpath/Openpath.svelte';
  import SetMulti from '$lib/games/set/SetMulti.svelte';
  import Rps from '$lib/games/rps/Rps.svelte';
  import NumGuess from '$lib/games/numguess/NumGuess.svelte';
  import Quattro from '$lib/games/quattro/Quattro.svelte';
  import Smt from '$lib/games/smt/Smt.svelte';

  let ws: GameWs | null = null;
  let copied = false;
  let copiedT: ReturnType<typeof setTimeout> | null = null;

  onMount(() => {
    ws = connectRoom($page.params.id);
  });

  onDestroy(() => {
    ws?.close();
    if (copiedT) clearTimeout(copiedT);
  });

  function copyLink() {
    navigator.clipboard.writeText(location.href).then(() => {
      copied = true;
      if (copiedT) clearTimeout(copiedT);
      copiedT = setTimeout(() => (copied = false), 1500);
    });
  }

  $: state = ws?.state;
  $: messages = ws?.messages;
  $: room = $state?.room;
  $: meta = room ? gameById(room.game) : undefined;
</script>

<main>
  <a class="back" href="/">← 게임 목록</a>

  {#if !ws || $state?.status === 'connecting'}
    <p class="info">연결 중…</p>
  {:else if $state?.status === 'error' || $state?.status === 'closed'}
    <div class="err">
      <h3>방에 연결할 수 없어요</h3>
      <p>방 코드를 확인하거나 다시 시도해 주세요.</p>
      <button on:click={() => location.reload()}>다시 시도</button>
    </div>
  {:else if !room}
    <p class="info">방 정보 로딩 중…</p>
  {:else}
    <header class="hdr" style="--accent: {meta?.accent ?? '#ffd166'}">
      <div class="left">
        <span class="emoji">{meta?.emoji ?? '🎲'}</span>
        <h1>{meta?.name ?? room.game}</h1>
      </div>
      <div class="right">
        <div class="code">
          <span class="lbl">방 코드</span>
          <code>{room.id}</code>
        </div>
        <button class="share" on:click={copyLink}>{copied ? '복사됨!' : '🔗 링크 복사'}</button>
      </div>
    </header>

    <div class="players">
      {#each $state?.players ?? [] as p (p.id)}
        <span class="player" class:me={p.id === $state?.you}>
          {p.name}{p.id === $state?.you ? ' (나)' : ''}
        </span>
      {/each}
      {#each Array(Math.max(0, room.capacity - ($state?.players.length ?? 0))) as _}
        <span class="player slot">대기 중…</span>
      {/each}
    </div>

    <div class="game-area">
      {#if ws && $state?.you}
        {#if room.game === 'black-white'}
          <BlackWhite {ws} you={$state.you} players={$state.players} capacity={room.capacity} />
        {:else if room.game === 'dobutsu'}
          <Dobutsu {ws} you={$state.you} players={$state.players} capacity={room.capacity} />
        {:else if room.game === 'indian-poker'}
          <IndianPoker {ws} you={$state.you} players={$state.players} capacity={room.capacity} />
        {:else if room.game === 'openpath'}
          <Openpath {ws} you={$state.you} players={$state.players} capacity={room.capacity} />
        {:else if room.game === 'set'}
          <SetMulti {ws} you={$state.you} players={$state.players} />
        {:else if room.game === 'rps'}
          <Rps {ws} you={$state.you} players={$state.players} />
        {:else if room.game === 'numguess'}
          <NumGuess {ws} you={$state.you} players={$state.players} />
        {:else if room.game === 'quattro'}
          <Quattro {ws} you={$state.you} players={$state.players} />
        {:else if room.game === 'smt'}
          <Smt {ws} you={$state.you} players={$state.players} />
        {:else}
          <div class="placeholder">
            <p>{meta?.name ?? room.game} 게임은 준비중입니다 🛠️</p>
          </div>
        {/if}
      {/if}
    </div>
  {/if}
</main>

<style>
  main { max-width: 820px; margin: 0 auto; padding: 16px; }
  .back { color: #8895a3; font-size: 13px; }
  .info, .err { text-align: center; padding: 60px 20px; color: #8895a3; }
  .err button {
    background: rgba(255,255,255,0.08);
    color: #e8edf3;
    border: 1px solid rgba(255,255,255,0.12);
    border-radius: 8px;
    padding: 8px 18px;
    cursor: pointer;
    margin-top: 8px;
  }

  .hdr {
    --accent: #ffd166;
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 10px;
    padding: 14px;
    background: rgba(255,255,255,0.04);
    border-top: 3px solid var(--accent);
    border-radius: 12px;
    margin: 12px 0 14px;
  }
  .left { display: flex; align-items: center; gap: 10px; }
  .left .emoji { font-size: 28px; }
  .left h1 { margin: 0; font-size: 22px; color: var(--accent); }
  .right { display: flex; align-items: center; gap: 10px; }
  .code { display: flex; flex-direction: column; align-items: flex-start; line-height: 1; }
  .code .lbl { font-size: 10px; color: #8895a3; }
  .code code {
    font-family: ui-monospace, monospace;
    font-size: 18px;
    color: #e8edf3;
    letter-spacing: 1px;
  }
  .share {
    background: rgba(255,255,255,0.08);
    color: #e8edf3;
    border: 1px solid rgba(255,255,255,0.12);
    border-radius: 8px;
    padding: 8px 14px;
    cursor: pointer;
    font-size: 13px;
  }
  .share:hover { background: rgba(255,255,255,0.14); }

  .players {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
    margin-bottom: 16px;
  }
  .player {
    background: rgba(255,255,255,0.06);
    color: #c0c8d2;
    border-radius: 999px;
    padding: 4px 12px;
    font-size: 12px;
  }
  .player.me { background: rgba(255,209,102,0.2); color: #ffd166; font-weight: 600; }
  .player.slot { background: rgba(255,255,255,0.03); color: #6c7886; font-style: italic; }

  .game-area { min-height: 240px; }
  .placeholder {
    padding: 60px 20px;
    text-align: center;
    background: rgba(255,255,255,0.03);
    border: 1px dashed rgba(255,255,255,0.12);
    border-radius: 12px;
    color: #8895a3;
  }
</style>
