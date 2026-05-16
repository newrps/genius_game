<script lang="ts">
  import { GAMES } from '$lib/games';
</script>

<svelte:head>
  <title>Ps 지니어스 — 무료 두뇌 게임 5종 (결!합!·흑과 백·십이장기·인디언 홀덤·장기말)</title>
  <meta name="description" content="브라우저에서 무료로 즐기는 두뇌 게임 5종. 솔로(봇 대전) + 친구와 실시간 매칭. 더 지니어스 스타일 게임 모음." />
  <link rel="canonical" href="https://aaa.zam.kr/" />
</svelte:head>

<main>
  <header>
    <h1>🧠 Ps 지니어스</h1>
    <p class="subtitle">두뇌 게임 모음 — 솔로 / 친구 매칭</p>
  </header>

  <section class="grid">
    {#each GAMES as g}
      <a class="card" href="/play/{g.id}" style="--accent: {g.accent}">
        <div class="emoji">{g.emoji}</div>
        <div class="badges">
          <span class="badge mode" class:solo={g.mode === 'solo'} class:multi={g.mode === 'multi'}>
            {g.mode === 'solo' ? '솔로' : `${g.minPlayers}${g.minPlayers !== g.maxPlayers ? `~${g.maxPlayers}` : ''}인`}
          </span>
          <span class="badge diff">{g.difficulty}</span>
          {#if g.status === 'todo'}
            <span class="badge soon">준비중</span>
          {:else if g.status === 'wip'}
            <span class="badge wip">개발중</span>
          {/if}
        </div>
        <h2>{g.name}</h2>
        <p class="tagline">{g.tagline}</p>
        <p class="desc">{g.desc}</p>
      </a>
    {/each}
  </section>

  <footer>
    <p>모티브: tvN 〈더 지니어스〉 시즌 1~4. 본 사이트는 비공식 두뇌게임 모음입니다.</p>
  </footer>
</main>

<style>
  main {
    max-width: 1100px;
    margin: 0 auto;
    padding: 48px 20px 60px;
  }
  header { text-align: center; margin-bottom: 40px; }
  h1 {
    margin: 0;
    font-size: 44px;
    letter-spacing: -1px;
    background: linear-gradient(135deg, #ffd166, #ff8a00, #e31837);
    -webkit-background-clip: text;
    background-clip: text;
    color: transparent;
  }
  .subtitle { color: #8895a3; margin-top: 6px; }

  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
    gap: 16px;
  }
  .card {
    --accent: #ffd166;
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 22px 20px 20px;
    background: rgba(255,255,255,0.04);
    border: 1px solid rgba(255,255,255,0.07);
    border-radius: 16px;
    color: inherit;
    text-decoration: none;
    transition: transform 0.15s, border-color 0.15s, background 0.15s;
    overflow: hidden;
  }
  .card::before {
    content: '';
    position: absolute; top: 0; left: 0; right: 0; height: 3px;
    background: var(--accent);
    opacity: 0.7;
  }
  .card:hover {
    transform: translateY(-3px);
    border-color: var(--accent);
    background: rgba(255,255,255,0.06);
  }
  .emoji { font-size: 42px; line-height: 1; }
  .badges { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 4px; }
  .badge {
    font-size: 11px; padding: 2px 8px; border-radius: 999px;
    background: rgba(255,255,255,0.08); color: #c0c8d2;
  }
  .badge.solo { background: rgba(102,179,255,0.2); color: #9bc8ff; }
  .badge.multi { background: rgba(255,138,0,0.2); color: #ffc066; }
  .badge.soon { background: rgba(108,120,134,0.2); color: #8895a3; }
  .badge.wip { background: rgba(255,209,102,0.2); color: #ffd166; }
  .card h2 { margin: 4px 0 0; font-size: 22px; color: var(--accent); }
  .tagline { margin: 0; color: #c0c8d2; font-size: 13px; font-weight: 500; }
  .desc { margin: 4px 0 0; color: #8895a3; font-size: 12px; line-height: 1.5; }

  footer {
    text-align: center;
    color: #6c7886;
    font-size: 11px;
    margin-top: 48px;
  }

  @media (max-width: 480px) {
    h1 { font-size: 32px; }
    main { padding: 28px 14px 40px; }
    .grid { grid-template-columns: 1fr; }
  }
</style>
