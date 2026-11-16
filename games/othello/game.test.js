// Node test for Othello. Checks the rules, that each computer level is
// stronger than the one below it, and drives game.js through a fake DOM.
// Run: node games/othello/game.test.js
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = file => fs.readFileSync(path.join(__dirname, file), 'utf8');

function loadRules() {
  const context = { Math };
  vm.createContext(context);
  vm.runInContext(read('rules.js'), context, { filename: 'rules.js' });
  vm.runInContext('globalThis.rules = { SIZE, DIFFICULTIES, opponent, startingBoard, flipsFor, legalMoves, applyMove, countDiscs, nextTurn, winner, chooseMove };', context);
  return context.rules;
}

const rules = loadRules();

// Seeded random so the matches below are repeatable.
function seeded(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

function boardFrom(rows) {
  return rows.join('').split('').map(ch => (ch === 'B' ? 'black' : ch === 'W' ? 'white' : null));
}

// ---- Rules
{
  const start = rules.startingBoard();
  assert.deepStrictEqual({ ...rules.countDiscs(start) }, { black: 2, white: 2 });
  const opening = [...rules.legalMoves(start, "black").map(move => move.index)].sort((a, b) => a - b);
  assert.deepStrictEqual(opening, [19, 26, 37, 44], 'black has the four classic opening moves');

  const after = rules.applyMove(start, 19, 'black');
  assert.deepStrictEqual([...after.flips], [27]);
  assert.deepStrictEqual({ ...rules.countDiscs(after.board) }, { black: 4, white: 1 });
  assert.strictEqual(rules.applyMove(start, 0, 'black'), null, 'an illegal move is refused');
  assert.strictEqual(start[27], 'white', 'applyMove does not change the old board');
}

{
  // One move flips in several directions at once.
  const board = boardFrom([
    'B..B..B.',
    '.W.W.W..',
    '..WWW...',
    'BWW.WWWB',
    '..WWW...',
    '.W.W.W..',
    'B..B..B.',
    '........'
  ]);
  const flips = rules.flipsFor(board, 27, 'black');
  assert.strictEqual(flips.length, 17, 'all eight directions flip (2 per line, 3 to the right)');
}

{
  // White has nowhere to go, so black moves again.
  const board = boardFrom([
    'BBBBBBBB',
    'BBBBBBBB',
    'BBBBBBBB',
    'BBBBBBBB',
    'BBBBBBBB',
    'BBBBBBBB',
    'BBBBBBW.',
    'BBBBBB..'
  ]);
  assert.strictEqual(rules.legalMoves(board, 'white').length, 0);
  const turn = rules.nextTurn(board, 'black');
  assert.strictEqual(turn.player, 'black');
  assert.strictEqual(turn.passed, 'white');

  const full = rules.applyMove(board, 55, 'black').board;
  assert.strictEqual(rules.nextTurn(full, 'black').player, null, 'nobody can move: game over');
  assert.strictEqual(rules.winner(full), 'black');
}

// ---- Computer levels
assert.deepStrictEqual([...Object.keys(rules.DIFFICULTIES)], ['beginner', 'moderate', 'advanced']);

{
  // Every level takes a free corner.
  const board = boardFrom([
    '.WWWWWB.',
    '........',
    '........',
    '...WB...',
    '...BW...',
    '........',
    '........',
    '........'
  ]);
  for (const level of ['moderate', 'advanced']) {
    assert.strictEqual(rules.chooseMove(board, 'black', level, seeded(1)), 0, `${level} grabs the corner`);
  }
}

function playMatch(blackLevel, whiteLevel, random) {
  let board = rules.startingBoard();
  let player = 'black';
  while (player) {
    const index = rules.chooseMove(board, player, player === 'black' ? blackLevel : whiteLevel, random);
    board = rules.applyMove(board, index, player).board;
    player = rules.nextTurn(board, player).player;
  }
  return rules.winner(board);
}

function series(strong, weak, games) {
  const random = seeded(42);
  let wins = 0;
  let slowest = 0;
  for (let game = 0; game < games; game++) {
    const strongColor = game % 2 ? 'white' : 'black';
    const started = Date.now();
    const result = strongColor === 'black' ? playMatch(strong, weak, random) : playMatch(weak, strong, random);
    slowest = Math.max(slowest, Date.now() - started);
    if (result === strongColor) wins++;
  }
  return { wins, slowest };
}

{
  const moderate = series('moderate', 'beginner', 20);
  assert.ok(moderate.wins >= 14, `moderate beat beginner ${moderate.wins}/20`);
  const advanced = series('advanced', 'moderate', 6);
  assert.ok(advanced.wins >= 5, `advanced beat moderate ${advanced.wins}/6`);
  assert.ok(advanced.slowest < 20000, `an advanced game took ${advanced.slowest} ms`);
  console.log(`moderate beat beginner ${moderate.wins}/20, advanced beat moderate ${advanced.wins}/6`);
}

{
  // The advanced player's slowest single move should still feel snappy.
  const random = seeded(7);
  let board = rules.startingBoard();
  let player = 'black';
  let slowest = 0;
  while (player) {
    const started = Date.now();
    const index = rules.chooseMove(board, player, 'advanced', random);
    slowest = Math.max(slowest, Date.now() - started);
    board = rules.applyMove(board, index, player).board;
    player = rules.nextTurn(board, player).player;
  }
  assert.ok(slowest < 1500, `slowest advanced move took ${slowest} ms`);
  console.log(`slowest advanced move: ${slowest} ms`);
}

// ---- Page flow through a fake DOM
function fakeElement(tag = 'div') {
  const classes = new Set();
  const element = {
    tagName: tag, children: [], dataset: {}, attributes: {}, listeners: {}, style: { setProperty() {} },
    textContent: '', hidden: false, disabled: false, checked: false, value: '', tabIndex: 0, parent: null,
    classList: {
      add: name => classes.add(name),
      remove: name => classes.delete(name),
      contains: name => classes.has(name),
      toggle: (name, on) => (on ? classes.add(name) : classes.delete(name))
    },
    get className() { return [...classes].join(' '); },
    set className(value) { classes.clear(); value.split(' ').filter(Boolean).forEach(name => classes.add(name)); },
    get firstElementChild() { return element.children[0] || null; },
    setAttribute(name, value) { element.attributes[name] = value; },
    addEventListener(type, handler) { (element.listeners[type] ??= []).push(handler); },
    appendChild(child) { child.parent = element; element.children.push(child); return child; },
    remove() { if (element.parent) element.parent.children.splice(element.parent.children.indexOf(element), 1); },
    focus() {},
    click() { (element.listeners.click || []).forEach(handler => handler({})); }
  };
  return element;
}

function loadPage(storage = {}) {
  const elements = {};
  const timers = [];
  const modeInputs = ['computer', 'friend'].map(value => Object.assign(fakeElement('input'), { value }));
  const context = {
    Math, Set, Object,
    document: {
      getElementById: id => (elements[id] ??= fakeElement()),
      createElement: tag => fakeElement(tag),
      querySelectorAll: () => modeInputs,
      body: fakeElement('body')
    },
    localStorage: { getItem: key => storage[key] ?? null, setItem: (key, value) => { storage[key] = String(value); } },
    matchMedia: () => ({ matches: true }),
    setTimeout: handler => timers.push(handler),
    clearTimeout: () => timers.splice(0)
  };
  vm.createContext(context);
  vm.runInContext(read('rules.js'), context, { filename: 'rules.js' });
  vm.runInContext(read('game.js'), context, { filename: 'game.js' });
  const cells = elements.board.children;
  const runComputer = () => { while (timers.length) timers.shift()(); };
  const discs = () => cells.filter(cell => cell.firstElementChild).length;
  return { elements, cells, modeInputs, storage, runComputer, discs };
}

{
  const page = loadPage({ 'othello-mode': 'friend' });
  assert.strictEqual(page.cells.length, 64);
  assert.strictEqual(page.elements.status.textContent, "Black's turn.");
  assert.strictEqual(page.elements['computer-options'].hidden, true, 'no computer options in 2-player mode');
  assert.strictEqual(page.cells.filter(cell => cell.classList.contains('legal')).length, 4);

  page.cells[0].click();
  assert.strictEqual(page.discs(), 4, 'clicking an illegal square does nothing');

  page.cells[19].click();
  assert.strictEqual(page.discs(), 5);
  assert.strictEqual(page.elements['count-black'].textContent, 4);
  assert.strictEqual(page.elements.status.textContent, "White's turn.");

  page.elements.undo.click();
  assert.strictEqual(page.discs(), 4, 'undo takes the move back');
  assert.strictEqual(page.elements.undo.disabled, true);
}

{
  const page = loadPage({ 'othello-mode': 'computer', 'othello-difficulty': 'advanced', 'othello-side': 'black' });
  assert.strictEqual(page.elements.status.textContent, 'Your turn.');
  assert.strictEqual(page.elements['name-white'].textContent, 'Computer');
  page.cells[19].click();
  assert.strictEqual(page.elements.status.textContent, 'The computer is thinking…');
  assert.strictEqual(page.cells.filter(cell => cell.classList.contains('legal')).length, 0, 'no moves while the computer thinks');
  page.runComputer();
  assert.strictEqual(page.discs(), 6, 'the computer answered');
  assert.strictEqual(page.elements.status.textContent, 'Your turn.');

  page.elements.undo.click();
  assert.strictEqual(page.discs(), 4, 'undo vs the computer goes back to your last turn');

  // Play a whole game against the computer by always taking the first legal square.
  let guard = 0;
  while (page.elements.status.textContent !== '' && !/win|draw/.test(page.elements.status.textContent) && guard++ < 200) {
    const legal = page.cells.find(cell => cell.classList.contains('legal'));
    if (legal) legal.click();
    page.runComputer();
  }
  assert.match(page.elements.status.textContent, /win|draw/, 'the game reaches an end');
}

{
  // Playing white: the computer opens.
  const page = loadPage({ 'othello-mode': 'computer', 'othello-side': 'white', 'othello-difficulty': 'beginner' });
  assert.strictEqual(page.elements.status.textContent, 'The computer is thinking…');
  page.runComputer();
  assert.strictEqual(page.discs(), 5);
  assert.strictEqual(page.elements.status.textContent, 'Your turn.');
}

console.log('othello: all tests passed');
