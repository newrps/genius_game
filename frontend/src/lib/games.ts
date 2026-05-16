export type GameMode = 'solo' | 'multi' | 'both';

export type GameMeta = {
  id: string;
  name: string;
  emoji: string;
  tagline: string;
  mode: GameMode;
  minPlayers: number;
  maxPlayers: number;
  difficulty: '쉬움' | '보통' | '어려움';
  desc: string;
  /** UI 액센트 컬러 */
  accent: string;
  /** 구현 상태 */
  status: 'ready' | 'wip' | 'todo';
};

export const GAMES: GameMeta[] = [
  {
    id: 'set',
    name: '결!합!',
    emoji: '🃏',
    tagline: '9장에서 합 찾기 — 솔로/친구',
    mode: 'both',
    minPlayers: 1,
    maxPlayers: 2,
    difficulty: '보통',
    desc: '모양·도형색·배경색 3속성이 모두 같거나 모두 다른 3장 찾기. 합 +1, 결 +3. 봇 대전과 친구 매칭 모두 지원.',
    accent: '#ff8a00',
    status: 'ready'
  },
  {
    id: 'black-white',
    name: '흑과 백',
    emoji: '⚫⚪',
    tagline: '0~8 타일 동시 공개 심리전',
    mode: 'both',
    minPlayers: 1,
    maxPlayers: 2,
    difficulty: '쉬움',
    desc: '각자 0~8 타일 9장. 매 라운드 1장씩 동시 공개, 큰 쪽 승. 사용한 타일은 사라짐.',
    accent: '#e8edf3',
    status: 'ready'
  },
  {
    id: 'dobutsu',
    name: '십이장기',
    emoji: '🐘',
    tagline: '3×4 미니 동물 장기',
    mode: 'both',
    minPlayers: 1,
    maxPlayers: 2,
    difficulty: '보통',
    desc: '사자·코끼리·기린·병아리 네 말로 상대 사자 잡기. 잡은 말은 다시 둘 수 있음.',
    accent: '#66b3ff',
    status: 'ready'
  },
  {
    id: 'indian-poker',
    name: '인디언 홀덤',
    emoji: '🎲',
    tagline: '내 카드만 안 보이는 베팅 포커',
    mode: 'multi',
    minPlayers: 2,
    maxPlayers: 5,
    difficulty: '어려움',
    desc: '자기 카드는 못 보고 상대 카드만 보임. 콜·레이즈·폴드로 가장 큰 카드 맞추기. 시작 칩 20.',
    accent: '#ff6b9d',
    status: 'ready'
  },
  {
    id: 'openpath',
    name: '장기말',
    emoji: '♟️',
    tagline: '5×5 비밀 점수판 위 말 이동',
    mode: 'both',
    minPlayers: 1,
    maxPlayers: 2,
    difficulty: '보통',
    desc: '5×5 그리드 각 칸에 1~5 비공개 점수. 한 칸씩 이동하며 합산, 점수 더 큰 쪽 승.',
    accent: '#a78bfa',
    status: 'ready'
  },
  {
    id: 'rps',
    name: '베팅 가위바위보',
    emoji: '✊',
    tagline: '봇 관전자 3명 + 베팅 (지니어스 룰)',
    mode: 'both',
    minPlayers: 1,
    maxPlayers: 2,
    difficulty: '보통',
    desc: '후보 2명 + 봇 관전자 3명. 매 라운드 모두 RPS 카드 비공개 제출, 후보들은 4가지 결과(관전자 3 + 상대) 중 "내가 이긴다"에 칩 분배 베팅. 직접 승리 보상(라운드별 1~3칩) + 베팅 적중 2배. 6라운드 후 칩 많은 쪽 승.',
    accent: '#3ecf8e',
    status: 'ready'
  },
  {
    id: 'numguess',
    name: '같은 숫자 찾기',
    emoji: '🔢',
    tagline: '상대 비밀 숫자 맞추기 추리',
    mode: 'both',
    minPlayers: 1,
    maxPlayers: 2,
    difficulty: '쉬움',
    desc: '각자 1~10 중 비밀 숫자 3개 선택. 차례로 상대 숫자 추측 — 적중 +1점. 먼저 3개 다 맞추거나 라운드 종료 후 점수 높은 쪽 승.',
    accent: '#ffd166',
    status: 'ready'
  },
  {
    id: 'quattro',
    name: '콰트로',
    emoji: '🎴',
    tagline: '4색·4숫자 카드로 콰트로 만들기 (지니어스 룰)',
    mode: 'both',
    minPlayers: 1,
    maxPlayers: 2,
    difficulty: '어려움',
    desc: '카드 26장(1~6×4색 + 0×2). 각자 4장 + 가상 관전자 6명×3장. 매 턴 카드 1장 공개 + 관전자 1명과 1장 교환. 4턴 후 색·숫자 모두 다른 4장(콰트로) 만든 쪽 승.',
    accent: '#f59e0b',
    status: 'ready'
  },
  {
    id: 'smt',
    name: '해 달 별',
    emoji: '☀️',
    tagline: '비밀 카드 + 봇 배팅자 (지니어스 룰)',
    mode: 'both',
    minPlayers: 1,
    maxPlayers: 2,
    difficulty: '보통',
    desc: '시작 가넷 10. 매 라운드 ☀️·🌙·⭐ 중 1장 비밀 선택, 봇 배팅자 5명이 예측 베팅. ☀️>🌙>⭐>☀️ 승자 +3, 봇 적중 시 그 플레이어 −1, 빗나감 시 +1. 6라운드 후 가넷 많은 쪽 승.',
    accent: '#fb923c',
    status: 'ready'
  }
];

export function gameById(id: string): GameMeta | undefined {
  return GAMES.find((g) => g.id === id);
}
