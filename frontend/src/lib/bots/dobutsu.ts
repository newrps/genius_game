import type { BotStrategy } from '$lib/botWs';
import {
  type Cell, type Owner, type Kind, type Board,
  initialBoard, legalMoves, dropTargets, ROWS, COLS, isAttacked, findLion
} from '$lib/games/dobutsu/Dobutsu.svelte';

export type Difficulty = 'easy' | 'medium' | 'hard';

// 봇은 owner=1 (사용자 P0=먼저 입장)
export function createDobutsuBot(difficulty: Difficulty = 'medium'): BotStrategy {
  let board: Board = initialBoard();
  let myHand: Kind[] = [];
  let oppHand: Kind[] = [];
  const BOT: Owner = 1;
  const USR: Owner = 0;

  function cloneBoard(b: Board): Board {
    return b.map((r) => r.slice()) as Board;
  }
  function applyMove(b: Board, fromR: number, fromC: number, toR: number, toC: number, by: Owner): { board: Board; captured: Kind | null } {
    const piece = b[fromR][fromC];
    if (!piece) return { board: b, captured: null };
    const target = b[toR][toC];
    const nb = cloneBoard(b);
    nb[fromR][fromC] = null;
    let placed = piece;
    if (piece.kind === 'C' && ((by === 0 && toR === 0) || (by === 1 && toR === 3))) {
      placed = { kind: 'H', owner: by };
    }
    nb[toR][toC] = placed;
    const cap = target ? (target.kind === 'H' ? 'C' : target.kind) : null;
    return { board: nb, captured: cap };
  }
  function applyDrop(b: Board, kind: Kind, toR: number, toC: number, by: Owner): Board {
    if (b[toR][toC]) return b;
    const nb = cloneBoard(b);
    nb[toR][toC] = { kind, owner: by };
    return nb;
  }

  function commitMove(fromR: number, fromC: number, toR: number, toC: number, by: Owner) {
    const r = applyMove(board, fromR, fromC, toR, toC, by);
    board = r.board;
    if (r.captured) {
      if (by === BOT) myHand.push(r.captured);
      else oppHand.push(r.captured);
    }
  }
  function commitDrop(kind: Kind, toR: number, toC: number, by: Owner) {
    board = applyDrop(board, kind, toR, toC, by);
    const hand = by === BOT ? myHand : oppHand;
    const i = hand.indexOf(kind);
    if (i >= 0) hand.splice(i, 1);
  }

  type Candidate =
    | { kind: 'move'; from: [number, number]; to: [number, number]; score: number }
    | { kind: 'drop'; piece: Kind; to: [number, number]; score: number };

  function evaluateMove(c: Candidate): number {
    let s = c.score;
    // 후보 적용 후 가상 보드
    let nb: Board;
    if (c.kind === 'move') {
      const r = applyMove(board, c.from[0], c.from[1], c.to[0], c.to[1], BOT);
      nb = r.board;
      if (r.captured === 'L') return 10000; // 사자 잡음
      if (r.captured) s += pieceValue(r.captured);
      // Try: 봇 사자가 끝줄(row 3) 도달 + 공격받지 않으면 큰 점수
      if (board[c.from[0]][c.from[1]]?.kind === 'L' && c.to[0] === 3) {
        if (!isAttacked(nb, 3, c.to[1], USR)) return 9000;
      }
    } else {
      nb = applyDrop(board, c.piece, c.to[0], c.to[1], BOT);
    }
    if (difficulty === 'hard') {
      // 1수 lookahead: 봇 수 후 사용자가 봇 사자 잡을 수 있나?
      const myLion = findLion(nb, BOT);
      if (myLion && isAttacked(nb, myLion[0], myLion[1], USR)) {
        s -= 80; // 위험한 수
      }
      // 사용자 사자 위협 (체크) +
      const userLion = findLion(nb, USR);
      if (userLion && isAttacked(nb, userLion[0], userLion[1], BOT)) {
        s += 30;
      }
    }
    return s;
  }

  function pieceValue(k: Kind): number {
    switch (k) {
      case 'L': return 1000;
      case 'H': return 6;
      case 'G': return 5;
      case 'E': return 5;
      case 'C': return 3;
    }
  }

  function pickBotAction(): { type: 'move' | 'drop'; payload: any } | null {
    const candidates: Candidate[] = [];

    // 보드 위 봇 말 이동
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const cell = board[r][c];
        if (cell && cell.owner === BOT) {
          for (const [nr, nc] of legalMoves(board, r, c)) {
            const target = board[nr][nc];
            const baseScore = target ? pieceValue(target.kind) * 10 : 1; // 잡는 수 점수↑
            candidates.push({ kind: 'move', from: [r, c], to: [nr, nc], score: baseScore });
          }
        }
      }
    }
    // drop 후보
    if (myHand.length > 0) {
      const tgts = dropTargets(board);
      for (const k of new Set(myHand)) {
        for (const [r, c] of tgts) {
          candidates.push({ kind: 'drop', piece: k, to: [r, c], score: 2 });
        }
      }
    }
    if (candidates.length === 0) return null;

    if (difficulty === 'easy') {
      const c = candidates[Math.floor(Math.random() * candidates.length)];
      return c.kind === 'move'
        ? { type: 'move', payload: { from_arr: c.from, to: c.to } }
        : { type: 'drop', payload: { kind: c.piece, to: c.to } };
    }

    // 평가 후 정렬
    const evaluated = candidates.map((c) => ({ c, s: evaluateMove(c) }));
    evaluated.sort((a, b) => b.s - a.s);
    // medium: top 3 중 무작위, hard: top 1~2
    const poolSize = difficulty === 'hard' ? 2 : 4;
    const top = evaluated.slice(0, Math.min(poolSize, evaluated.length));
    const pick = top[Math.floor(Math.random() * top.length)].c;
    return pick.kind === 'move'
      ? { type: 'move', payload: { from_arr: pick.from, to: pick.to } }
      : { type: 'drop', payload: { kind: pick.piece, to: pick.to } };
  }

  return {
    respondTo(msg) {
      if (msg.type === 'd_move' && Array.isArray(msg.from_arr)) {
        commitMove(msg.from_arr[0], msg.from_arr[1], msg.to[0], msg.to[1], USR);
      } else if (msg.type === 'd_drop' && Array.isArray(msg.to)) {
        commitDrop(msg.kind, msg.to[0], msg.to[1], USR);
      } else if (msg.type === 'd_restart') {
        board = initialBoard();
        myHand = [];
        oppHand = [];
        return { type: 'd_restart' };
      } else {
        return null;
      }
      const action = pickBotAction();
      if (!action) return null;
      if (action.type === 'move') {
        commitMove(action.payload.from_arr[0], action.payload.from_arr[1], action.payload.to[0], action.payload.to[1], BOT);
        return { type: 'd_move', from_arr: action.payload.from_arr, to: action.payload.to, turn: BOT };
      }
      if (action.type === 'drop') {
        commitDrop(action.payload.kind, action.payload.to[0], action.payload.to[1], BOT);
        return { type: 'd_drop', kind: action.payload.kind, to: action.payload.to, turn: BOT };
      }
      return null;
    }
  };
}
