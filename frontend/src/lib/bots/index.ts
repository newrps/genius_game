import { createBlackWhiteBot } from './blackwhite';
import { createSmtBot } from './smt';
import { createRpsBot } from './rps';
import { createNumGuessBot } from './numguess';
import { createOpenpathBot } from './openpath';
import { createIndianPokerBot } from './indianpoker';
import { createDobutsuBot } from './dobutsu';
import { createQuattroBot } from './quattro';
import type { BotStrategy } from '$lib/botWs';

export type Difficulty = 'easy' | 'medium' | 'hard';

export function getBotStrategy(gameId: string, difficulty: Difficulty = 'medium'): BotStrategy | null {
  switch (gameId) {
    case 'black-white': return createBlackWhiteBot(difficulty);
    case 'smt': return createSmtBot();
    case 'rps': return createRpsBot();
    case 'numguess': return createNumGuessBot();
    case 'openpath': return createOpenpathBot();
    case 'indian-poker': return createIndianPokerBot();
    case 'dobutsu': return createDobutsuBot(difficulty);
    case 'quattro': return createQuattroBot();
    default: return null;
  }
}

// 어떤 게임이 난이도 옵션을 지원하는지
export function supportsDifficulty(gameId: string): boolean {
  return ['dobutsu', 'black-white'].includes(gameId);
}
