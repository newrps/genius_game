export type GameMode = 'solo' | 'multi';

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
    tagline: '9장에서 합 3장 찾기 — 봇 대전',
    mode: 'solo',
    minPlayers: 1,
    maxPlayers: 1,
    difficulty: '보통',
    desc: '모양·도형색·배경색 3속성이 모두 같거나 모두 다른 3장 찾기. 10초 안에 "합!" 외쳐 +1점.',
    accent: '#ff8a00',
    status: 'ready'
  },
  {
    id: 'black-white',
    name: '흑과 백',
    emoji: '⚫⚪',
    tagline: '0~8 타일 동시 공개 심리전',
    mode: 'multi',
    minPlayers: 2,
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
    mode: 'multi',
    minPlayers: 2,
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
    mode: 'multi',
    minPlayers: 2,
    maxPlayers: 2,
    difficulty: '보통',
    desc: '5×5 그리드 각 칸에 1~5 비공개 점수. 한 칸씩 이동하며 합산, 점수 더 큰 쪽 승.',
    accent: '#a78bfa',
    status: 'ready'
  }
];

export function gameById(id: string): GameMeta | undefined {
  return GAMES.find((g) => g.id === id);
}
