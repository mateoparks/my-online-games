// Othello rules and the computer player. No DOM here, so game.js owns input
// and rendering and game.test.js can load this file on its own.
// A board is a flat array of 64 cells: 'black', 'white', or null.
const SIZE = 8;
const DIRECTIONS = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];

// Corners are gold, the squares that hand a corner away are poison.
const SQUARE_WEIGHTS = [
  120, -20, 20, 5, 5, 20, -20, 120,
  -20, -40, -5, -5, -5, -5, -40, -20,
  20, -5, 15, 3, 3, 15, -5, 20,
  5, -5, 3, 3, 3, 3, -5, 5,
  5, -5, 3, 3, 3, 3, -5, 5,
  20, -5, 15, 3, 3, 15, -5, 20,
  -20, -40, -5, -5, -5, -5, -40, -20,
  120, -20, 20, 5, 5, 20, -20, 120
];

const DIFFICULTIES = {
  beginner: { label: 'Beginner' },
  moderate: { label: 'Moderate' },
  advanced: { label: 'Advanced', depth: 5, endgameDepth: 10 }
};

function opponent(color) {
  return color === 'black' ? 'white' : 'black';
}

function startingBoard() {
  const board = Array(SIZE * SIZE).fill(null);
  board[27] = 'white';
  board[28] = 'black';
  board[35] = 'black';
  board[36] = 'white';
  return board;
}

function flipsFor(board, index, color) {
  if (board[index]) return [];
  const row = Math.floor(index / SIZE);
  const column = index % SIZE;
  const other = opponent(color);
  const flips = [];
  for (const [rowStep, columnStep] of DIRECTIONS) {
    const line = [];
    let r = row + rowStep;
    let c = column + columnStep;
    while (r >= 0 && r < SIZE && c >= 0 && c < SIZE && board[r * SIZE + c] === other) {
      line.push(r * SIZE + c);
      r += rowStep;
      c += columnStep;
    }
    if (line.length && r >= 0 && r < SIZE && c >= 0 && c < SIZE && board[r * SIZE + c] === color) {
      flips.push(...line);
    }
  }
  return flips;
}

function legalMoves(board, color) {
  const moves = [];
  for (let index = 0; index < board.length; index++) {
    const flips = flipsFor(board, index, color);
    if (flips.length) moves.push({ index, flips });
  }
  return moves;
}

function applyMove(board, index, color) {
  const flips = flipsFor(board, index, color);
  if (!flips.length) return null;
  const next = board.slice();
  next[index] = color;
  for (const flipped of flips) next[flipped] = color;
  return { board: next, flips };
}

function countDiscs(board) {
  let black = 0;
  let white = 0;
  for (const cell of board) {
    if (cell === 'black') black++;
    else if (cell === 'white') white++;
  }
  return { black, white };
}

// Who moves after `justMoved`: the opponent if they can, the same player
// again if the opponent must pass, or null when neither can move.
function nextTurn(board, justMoved) {
  const other = opponent(justMoved);
  if (legalMoves(board, other).length) return { player: other, passed: null };
  if (legalMoves(board, justMoved).length) return { player: justMoved, passed: other };
  return { player: null, passed: null };
}

function winner(board) {
  const { black, white } = countDiscs(board);
  if (black === white) return 'draw';
  return black > white ? 'black' : 'white';
}

function evaluate(board, color) {
  const other = opponent(color);
  let position = 0;
  let empties = 0;
  for (let index = 0; index < board.length; index++) {
    if (board[index] === color) position += SQUARE_WEIGHTS[index];
    else if (board[index] === other) position -= SQUARE_WEIGHTS[index];
    else empties++;
  }
  const mine = legalMoves(board, color).length;
  const theirs = legalMoves(board, other).length;
  const mobility = mine + theirs ? (100 * (mine - theirs)) / (mine + theirs) : 0;
  const { black, white } = countDiscs(board);
  const discs = color === 'black' ? black - white : white - black;
  // Disc count only matters once the board is nearly full.
  return position + mobility * 2 + (empties < 14 ? discs * (14 - empties) : 0);
}

function finalScore(board, color) {
  const { black, white } = countDiscs(board);
  const diff = color === 'black' ? black - white : white - black;
  return diff * 10000;
}

function negamax(board, color, depth, alpha, beta, passed) {
  const moves = legalMoves(board, color);
  if (!moves.length) {
    if (passed) return finalScore(board, color);
    return -negamax(board, opponent(color), depth, -beta, -alpha, true);
  }
  if (depth === 0) return evaluate(board, color);
  moves.sort((a, b) => SQUARE_WEIGHTS[b.index] - SQUARE_WEIGHTS[a.index]);
  let best = -Infinity;
  for (const move of moves) {
    const next = applyMove(board, move.index, color).board;
    const score = -negamax(next, opponent(color), depth - 1, -beta, -alpha, false);
    if (score > best) best = score;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  return best;
}

function pickRandom(list, random) {
  return list[Math.floor(random() * list.length)];
}

// Returns the board index the computer plays, or null if it has to pass.
function chooseMove(board, color, difficulty = 'moderate', random = Math.random) {
  const moves = legalMoves(board, color);
  if (!moves.length) return null;

  if (difficulty === 'beginner') {
    // Mostly random, but grabs a corner when one is lying right there.
    const corners = moves.filter(move => SQUARE_WEIGHTS[move.index] === 120);
    if (corners.length && random() < 0.5) return pickRandom(corners, random).index;
    return pickRandom(moves, random).index;
  }

  if (difficulty === 'moderate') {
    let bestScore = -Infinity;
    let best = [];
    for (const move of moves) {
      const next = applyMove(board, move.index, color).board;
      const score = SQUARE_WEIGHTS[move.index] + move.flips.length - legalMoves(next, opponent(color)).length * 3;
      if (score > bestScore) {
        bestScore = score;
        best = [move];
      } else if (score === bestScore) {
        best.push(move);
      }
    }
    return pickRandom(best, random).index;
  }

  const empties = board.filter(cell => !cell).length;
  const settings = DIFFICULTIES.advanced;
  const depth = empties <= settings.endgameDepth ? empties : settings.depth;
  moves.sort((a, b) => SQUARE_WEIGHTS[b.index] - SQUARE_WEIGHTS[a.index]);
  let bestScore = -Infinity;
  let best = [];
  let alpha = -Infinity;
  for (const move of moves) {
    const next = applyMove(board, move.index, color).board;
    const score = -negamax(next, opponent(color), depth - 1, -Infinity, -alpha, false);
    if (score > bestScore) {
      bestScore = score;
      best = [move];
    } else if (score === bestScore) {
      best.push(move);
    }
    if (bestScore > alpha) alpha = bestScore;
  }
  return pickRandom(best, random).index;
}
