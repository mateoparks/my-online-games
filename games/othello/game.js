// Othello page: input, rendering and turn flow. The rules and the computer
// player live in rules.js.
const COMPUTER_DELAY = 600;
const COLUMN_LETTERS = 'ABCDEFGH';

const boardEl = document.getElementById('board');
const statusEl = document.getElementById('status');
const undoButton = document.getElementById('undo');
const hintsInput = document.getElementById('hints');
const difficultySelect = document.getElementById('difficulty');
const sideSelect = document.getElementById('side');
const computerOptions = document.getElementById('computer-options');
const modeInputs = document.querySelectorAll('input[name="mode"]');

let board;
let player;
let over;
let lastMove;
let history;
let placedIndex;
let computerTimer;
let confettiTimeout;
let focusIndex = 19;
let mode = readSetting('mode', 'computer', ['computer', 'friend']);
let difficulty = readSetting('difficulty', 'moderate', Object.keys(DIFFICULTIES));
let humanColor = readSetting('side', 'black', ['black', 'white']);
const cells = [];

function readSetting(name, fallback, allowed) {
  try {
    const value = localStorage.getItem(`othello-${name}`);
    return allowed.includes(value) ? value : fallback;
  } catch (_) {
    return fallback;
  }
}

function saveSetting(name, value) {
  try {
    localStorage.setItem(`othello-${name}`, value);
  } catch (_) {
    // Private browsing: settings just won't stick.
  }
}

function isComputerTurn() {
  return mode === 'computer' && !over && player === opponent(humanColor);
}

function playerName(color) {
  if (mode === 'computer') return color === humanColor ? 'You' : 'Computer';
  return color === 'black' ? 'Black' : 'White';
}

function buildBoard() {
  for (let index = 0; index < SIZE * SIZE; index++) {
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.className = 'cell';
    cell.dataset.index = index;
    cell.addEventListener('click', () => humanMove(index));
    cell.addEventListener('keydown', event => moveFocus(event, index));
    cell.addEventListener('focus', () => { focusIndex = index; updateTabStops(); });
    boardEl.appendChild(cell);
    cells.push(cell);
  }
}

function moveFocus(event, index) {
  const steps = { ArrowUp: -SIZE, ArrowDown: SIZE, ArrowLeft: -1, ArrowRight: 1 };
  let next;
  if (event.key in steps) {
    const row = Math.floor(index / SIZE);
    const column = index % SIZE;
    if (event.key === 'ArrowLeft' && column === 0) return;
    if (event.key === 'ArrowRight' && column === SIZE - 1) return;
    if (event.key === 'ArrowUp' && row === 0) return;
    if (event.key === 'ArrowDown' && row === SIZE - 1) return;
    next = index + steps[event.key];
  } else if (event.key === 'Home') {
    next = index - (index % SIZE);
  } else if (event.key === 'End') {
    next = index - (index % SIZE) + SIZE - 1;
  } else {
    return;
  }
  event.preventDefault();
  focusIndex = next;
  updateTabStops();
  cells[next].focus();
}

function updateTabStops() {
  cells.forEach((cell, index) => { cell.tabIndex = index === focusIndex ? 0 : -1; });
}

function newGame() {
  clearTimeout(computerTimer);
  clearConfetti();
  board = startingBoard();
  player = 'black';
  over = false;
  lastMove = null;
  placedIndex = null;
  history = [];
  render();
  scheduleComputer();
}

function humanMove(index) {
  if (over || isComputerTurn()) return;
  play(index);
}

function play(index) {
  const result = applyMove(board, index, player);
  if (!result) return;
  history.push({ board, player, lastMove });
  board = result.board;
  lastMove = index;
  placedIndex = index;
  const mover = player;
  const turn = nextTurn(board, mover);
  if (!turn.player) {
    finish();
    return;
  }
  player = turn.player;
  render(turn.passed ? `${passMessage(turn.passed)} ` : '');
  scheduleComputer();
}

function passMessage(color) {
  const name = playerName(color);
  return mode === 'computer' && color === humanColor
    ? 'You have no moves, so you pass.'
    : `${name} has no moves and passes.`;
}

function scheduleComputer() {
  if (!isComputerTurn()) return;
  computerTimer = setTimeout(() => {
    const index = chooseMove(board, player, difficulty);
    if (index !== null) play(index);
  }, COMPUTER_DELAY);
}

function undo() {
  if (!history.length) return;
  clearTimeout(computerTimer);
  clearConfetti();
  let snapshot = history.pop();
  // Against the computer, step back to the last position where it was your turn.
  while (mode === 'computer' && snapshot.player !== humanColor && history.length) {
    snapshot = history.pop();
  }
  board = snapshot.board;
  player = snapshot.player;
  lastMove = snapshot.lastMove;
  placedIndex = null;
  over = false;
  render();
  scheduleComputer();
}

function finish() {
  over = true;
  player = null;
  const result = winner(board);
  const { black, white } = countDiscs(board);
  const scoreLine = `${Math.max(black, white)}–${Math.min(black, white)}`;
  let message;
  if (result === 'draw') message = `It's a draw, ${black}–${white}!`;
  else if (mode === 'computer') message = result === humanColor ? `You win ${scoreLine}!` : `The computer wins ${scoreLine}.`;
  else message = `${playerName(result)} wins ${scoreLine}!`;
  render();
  statusEl.textContent = message;
  if (result !== 'draw' && (mode === 'friend' || result === humanColor)) celebrate(result);
}

function render(prefix = '') {
  const moves = over ? [] : legalMoves(board, player);
  const legal = new Set(moves.map(move => move.index));
  const humanTurn = !over && !isComputerTurn();

  cells.forEach((cell, index) => {
    const color = board[index];
    let disc = cell.firstElementChild;
    if (color && !disc) {
      disc = document.createElement('span');
      disc.className = 'disc';
      cell.appendChild(disc);
    } else if (!color && disc) {
      disc.remove();
      disc = null;
    }
    if (disc) {
      disc.classList.toggle('black', color === 'black');
      disc.classList.toggle('white', color === 'white');
      disc.classList.toggle('placed', index === placedIndex);
    }
    const canPlay = humanTurn && legal.has(index);
    cell.classList.toggle('legal', canPlay);
    cell.classList.toggle('last', index === lastMove);
    cell.setAttribute('aria-disabled', canPlay ? 'false' : 'true');
    const name = `${COLUMN_LETTERS[index % SIZE]}${Math.floor(index / SIZE) + 1}`;
    cell.setAttribute('aria-label', `${name}, ${color || (canPlay ? 'empty, you can play here' : 'empty')}`);
  });
  placedIndex = null;

  boardEl.classList.toggle('hints-on', hintsInput.checked);
  if (player) boardEl.style.setProperty('--ghost-color', `var(--disc-${player})`);

  const { black, white } = countDiscs(board);
  document.getElementById('count-black').textContent = black;
  document.getElementById('count-white').textContent = white;
  document.getElementById('name-black').textContent = playerName('black');
  document.getElementById('name-white').textContent = playerName('white');
  document.getElementById('score-black').classList.toggle('active', player === 'black');
  document.getElementById('score-white').classList.toggle('active', player === 'white');

  undoButton.disabled = !history.length;
  if (over) return;
  let turnText;
  if (isComputerTurn()) turnText = 'The computer is thinking…';
  else if (mode === 'computer') turnText = 'Your turn.';
  else turnText = `${playerName(player)}'s turn.`;
  statusEl.textContent = prefix + turnText;
}

function celebrate(color) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  clearConfetti();
  const confetti = document.createElement('div');
  confetti.id = 'confetti';
  confetti.setAttribute('aria-hidden', 'true');
  const colors = [`var(--disc-${color})`, 'var(--aqua-bright)', 'var(--felt)'];
  for (let pieceNumber = 0; pieceNumber < 100; pieceNumber++) {
    const piece = document.createElement('span');
    piece.className = 'confetti-piece';
    piece.style.setProperty('--left', `${Math.random() * 100}vw`);
    piece.style.setProperty('--drift', `${-12 + Math.random() * 24}vw`);
    piece.style.setProperty('--rotation', `${360 + Math.random() * 720}deg`);
    piece.style.setProperty('--duration', `${1.8 + Math.random() * 1.5}s`);
    piece.style.setProperty('--delay', `${Math.random() * .45}s`);
    piece.style.setProperty('--piece-color', colors[pieceNumber % 3]);
    confetti.appendChild(piece);
  }
  document.body.appendChild(confetti);
  confettiTimeout = setTimeout(clearConfetti, 4000);
}

function clearConfetti() {
  clearTimeout(confettiTimeout);
  document.getElementById('confetti')?.remove();
}

function showModeOptions() {
  computerOptions.hidden = mode !== 'computer';
}

function setupControls() {
  modeInputs.forEach(input => {
    input.checked = input.value === mode;
    input.addEventListener('change', () => {
      mode = input.value;
      saveSetting('mode', mode);
      showModeOptions();
      newGame();
    });
  });
  difficultySelect.value = difficulty;
  difficultySelect.addEventListener('change', () => {
    difficulty = difficultySelect.value;
    saveSetting('difficulty', difficulty);
  });
  sideSelect.value = humanColor;
  sideSelect.addEventListener('change', () => {
    humanColor = sideSelect.value;
    saveSetting('side', humanColor);
    newGame();
  });
  hintsInput.checked = readSetting('hints', 'on', ['on', 'off']) === 'on';
  hintsInput.addEventListener('change', () => {
    saveSetting('hints', hintsInput.checked ? 'on' : 'off');
    boardEl.classList.toggle('hints-on', hintsInput.checked);
  });
  undoButton.addEventListener('click', undo);
  document.getElementById('reset').addEventListener('click', newGame);
  showModeOptions();
}

buildBoard();
updateTabStops();
setupControls();
newGame();
