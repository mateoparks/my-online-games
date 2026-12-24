// Node test for Fleet Strike: ship shapes and placement, shot resolution,
// each firing mode's turn logic, the replay, and the computer captains.
// Run: node games/fleet-strike/game.test.js
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = file => fs.readFileSync(path.join(__dirname, file), 'utf8');

const context = { Math, Object, Number, Array, Set, Map, Boolean, String };
vm.createContext(context);
vm.runInContext(read('rules.js'), context, { filename: 'rules.js' });
const rules = vm.runInContext(`({ GRID_MIN, GRID_MAX, MARK, SHIP_TYPES, FLEETS, normalizeOptions, fleetTypes, cellName,
  shipCells, canPlace, randomFleet, validFleet, shipVariants, makeFleetBoard, resolveShot, resolveVolley, validShots,
  newMatch, shotsAllowed, canTarget, recordShot, recordRound, marksAfter, chooseShots, targetView, unknownCells })`, context);

const plain = value => JSON.parse(JSON.stringify(value));

function seeded(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

// ---- Options
assert.deepStrictEqual(plain(rules.normalizeOptions({ size: 99, fleet: 'nope', mode: 'x' })), { size: 10, fleet: 'classic', mode: 'repeat' });
assert.deepStrictEqual(plain(rules.normalizeOptions({ size: '15', fleet: 'six', mode: 'salvo' })), { size: 15, fleet: 'six', mode: 'salvo' });
assert.strictEqual(rules.cellName(0, 0), 'A1');
assert.strictEqual(rules.cellName(14, 14), 'O15');

// ---- Leviathan: four in a line with one bump each side, 8 distinct shapes
{
  const leviathan = rules.SHIP_TYPES.leviathan;
  assert.strictEqual(leviathan.cells.length, 6);
  const drawn = rules.shipCells(leviathan, { row: 1, col: 1, rot: 0, flip: false });
  const grid = Array.from({ length: 4 }, () => [' ', ' ', ' ']);
  for (const [r, c] of drawn) grid[r][c] = 'x';
  assert.deepStrictEqual(grid.map(row => row.join('').trimEnd()), [' x', ' xx', 'xx', ' x'], 'Leviathan matches the drawing');
  // A half turn leaves it unchanged, so there are 2 turns x 2 mirror images.
  assert.strictEqual(rules.shipVariants(leviathan).length, 4, 'two turns times two mirror images');
  const mirrored = rules.shipCells(leviathan, { row: 1, col: 1, rot: 0, flip: true });
  assert.ok(rules.shipVariants(leviathan).length > 2 && JSON.stringify(mirrored) !== JSON.stringify(drawn), 'mirroring makes a different shape');
  assert.strictEqual(rules.shipVariants(rules.SHIP_TYPES.carrier).length, 2, 'a straight ship has two shapes');
  // Four quarter turns come back to the start.
  const turned = rules.shipCells(leviathan, { row: 5, col: 5, rot: 4, flip: true });
  assert.deepStrictEqual(plain(turned), plain(rules.shipCells(leviathan, { row: 5, col: 5, rot: 0, flip: true })));
}

// ---- Placement
{
  const types = rules.fleetTypes('classic');
  const carrier = { id: 'carrier', row: 0, col: 2, rot: 0, flip: false };
  assert.ok(rules.canPlace(types, [], 10, carrier));
  assert.ok(!rules.canPlace(types, [], 10, { ...carrier, col: 1 }), 'off the left edge');
  assert.ok(!rules.canPlace(types, [], 10, { ...carrier, col: 8 }), 'off the right edge');
  assert.ok(!rules.canPlace(types, [carrier], 10, { id: 'destroyer', row: 0, col: 4, rot: 0, flip: false }), 'overlap');
  assert.ok(rules.canPlace(types, [carrier], 10, { id: 'destroyer', row: 1, col: 4, rot: 0, flip: false }), 'touching is allowed');
  assert.ok(rules.canPlace(types, [carrier], 10, { id: 'carrier', row: 4, col: 4, rot: 1, flip: false }), 'a ship never blocks itself');

  for (const fleet of ['classic', 'six']) {
    for (let size = rules.GRID_MIN; size <= rules.GRID_MAX; size++) {
      const fleetTypes = rules.fleetTypes(fleet);
      const placements = rules.randomFleet(fleetTypes, size, seeded(size));
      assert.ok(rules.validFleet(fleetTypes, placements, size), `random ${fleet} fleet is legal on ${size}x${size}`);
    }
  }
  assert.strictEqual(rules.validFleet(types, [carrier], 10), false, 'a partial fleet is refused');
}

// ---- Shots against a fleet
{
  const types = rules.fleetTypes('classic');
  const placements = [
    { id: 'carrier', row: 0, col: 2, rot: 0, flip: false },
    { id: 'battleship', row: 2, col: 1, rot: 0, flip: false },
    { id: 'cruiser', row: 4, col: 1, rot: 0, flip: false },
    { id: 'submarine', row: 6, col: 1, rot: 0, flip: false },
    { id: 'destroyer', row: 8, col: 0, rot: 0, flip: false }
  ];
  const board = rules.makeFleetBoard(types, placements, 10);
  assert.strictEqual(rules.resolveShot(board, 9, 9).res, 'miss');
  assert.strictEqual(rules.resolveShot(board, 8, 0).res, 'hit');
  const sunk = rules.resolveShot(board, 8, 1);
  assert.strictEqual(sunk.res, 'sunk');
  assert.strictEqual(sunk.ship, 'destroyer');
  assert.deepStrictEqual(plain(sunk.cells), [[8, 0], [8, 1]]);
  assert.strictEqual(rules.validShots(board, [[8, 0]], 1), null, 'a repeated cell is refused');
  assert.strictEqual(rules.validShots(board, [[0, 0], [0, 0]], 2), null, 'the same cell twice in a volley is refused');
  assert.strictEqual(rules.validShots(board, [[0, 0], [1, 1]], 1), null, 'too many shots are refused');
  assert.strictEqual(rules.validShots(board, [[10, 0]], 1), null, 'off the board is refused');
  assert.deepStrictEqual(plain(rules.validShots(board, [[0, 0], [1, 1]], 2)), [[0, 0], [1, 1]]);
}

// ---- Turn-taking modes
function fixedMatch(mode) {
  const options = { size: 10, fleet: 'classic', mode };
  const types = rules.fleetTypes('classic');
  const fleets = [rules.randomFleet(types, 10, seeded(1)), rules.randomFleet(types, 10, seeded(2))];
  const boards = fleets.map(f => rules.makeFleetBoard(types, f, 10));
  return { match: rules.newMatch(options, ['A', 'B'], 0), boards, fleets };
}

function findCell(board, wantShip) {
  for (let i = 0; i < board.owner.length; i++) {
    if ((board.owner[i] >= 0) === wantShip && !board.shot[i]) return [Math.floor(i / 10), i % 10];
  }
  return null;
}

{
  const { match, boards } = fixedMatch('repeat');
  const hit = rules.resolveShot(boards[1], ...findCell(boards[1], true));
  assert.strictEqual(rules.recordShot(match, 0, 1, hit), true, 'repeat mode: a hit fires again');
  assert.strictEqual(match.turn, 0);
  const miss = rules.resolveShot(boards[1], ...findCell(boards[1], false));
  assert.strictEqual(rules.recordShot(match, 0, 1, miss), false);
  assert.strictEqual(match.turn, 1, 'a miss passes the turn');
  assert.ok(!rules.canTarget(match, 1, miss.r, miss.c), 'a cell cannot be fired on twice');
}

{
  const { match, boards } = fixedMatch('repeat');
  // A sinking hit also earns another shot.
  const destroyer = boards[1].ships.find(s => s.id === 'destroyer');
  rules.recordShot(match, 0, 1, rules.resolveShot(boards[1], ...destroyer.cells[0]));
  const sink = rules.resolveShot(boards[1], ...destroyer.cells[1]);
  assert.strictEqual(sink.res, 'sunk');
  assert.strictEqual(rules.recordShot(match, 0, 1, sink), true);
  assert.strictEqual(match.sunk[1].length, 1);
}

{
  const { match, boards } = fixedMatch('single');
  const hit = rules.resolveShot(boards[1], ...findCell(boards[1], true));
  assert.strictEqual(rules.recordShot(match, 0, 1, hit), false, 'single mode: a hit still passes the turn');
  assert.strictEqual(match.turn, 1);
}

{
  // Play a whole game by sinking every ship: the shooter wins.
  const { match, boards } = fixedMatch('repeat');
  for (const ship of boards[1].ships) {
    for (const cell of ship.cells) rules.recordShot(match, 0, 1, rules.resolveShot(boards[1], ...cell));
  }
  assert.ok(match.over);
  assert.strictEqual(match.winner, 0);
}

// ---- Simultaneous fire
{
  const { match, boards } = fixedMatch('salvo');
  assert.strictEqual(rules.shotsAllowed(match, 0), 5, 'one shot per ship afloat');
  const destroyer = boards[0].ships.find(s => s.id === 'destroyer');
  const incoming = rules.resolveVolley(boards[0], destroyer.cells);
  const outgoing = rules.resolveVolley(boards[1], [findCell(boards[1], false)]);
  rules.recordRound(match, [{ shooter: 0, target: 1, results: outgoing }, { shooter: 1, target: 0, results: incoming }]);
  assert.strictEqual(match.round, 2);
  assert.strictEqual(rules.shotsAllowed(match, 0), 4, 'losing a ship costs a shot next round');
  assert.strictEqual(rules.shotsAllowed(match, 1), 5);
  assert.ok(!match.over);
}

{
  // Both fleets sink in the same round: a draw.
  const { match, boards } = fixedMatch('salvo');
  const volleys = [0, 1].map(target => ({
    shooter: 1 - target,
    target,
    results: rules.resolveVolley(boards[target], boards[target].ships.flatMap(s => s.cells))
  }));
  rules.recordRound(match, volleys);
  assert.ok(match.over);
  assert.strictEqual(match.winner, 'draw');
}

// ---- Replay reconstruction
{
  const { match, boards } = fixedMatch('single');
  const shots = [[0, findCell(boards[1], true)], [1, findCell(boards[0], false)], [0, findCell(boards[1], false)]];
  for (const [shooter, cell] of shots) rules.recordShot(match, shooter, 1 - shooter, rules.resolveShot(boards[1 - shooter], ...cell));
  const middle = rules.marksAfter(match, 1);
  assert.strictEqual(middle.marks[1].filter(m => m !== rules.MARK.UNKNOWN).length, 1);
  assert.strictEqual(middle.marks[0].filter(m => m !== rules.MARK.UNKNOWN).length, 0);
  const end = rules.marksAfter(match, match.history.length);
  assert.deepStrictEqual(plain(end.marks), plain(match.marks), 'replaying everything matches the live marks');
}

// ---- Computer captains
function shotsToWin(level, options, random) {
  const types = rules.fleetTypes(options.fleet);
  const board = rules.makeFleetBoard(types, rules.randomFleet(types, options.size, random), options.size);
  const match = rules.newMatch(options, ['me', 'cpu'], 1);
  const seen = new Set();
  let shots = 0;
  while (!match.over) {
    const view = rules.targetView(match, 0);
    const count = rules.shotsAllowed(match, 1);
    const volley = rules.chooseShots(level, view, options.mode === 'salvo' ? Math.min(count, 4) : 1, random);
    assert.ok(volley.length > 0, `${level} always finds a shot`);
    for (const [r, c] of volley) {
      const key = r * options.size + c;
      assert.ok(!seen.has(key), `${level} never fires on the same cell twice`);
      assert.ok(rules.canTarget(match, 0, r, c));
      seen.add(key);
    }
    shots += volley.length;
    const results = rules.resolveVolley(board, volley);
    if (options.mode === 'salvo') rules.recordRound(match, [{ shooter: 1, target: 0, results }]);
    else {
      rules.recordShot(match, 1, 0, results[0]);
      match.turn = 1;
    }
    assert.ok(shots <= options.size * options.size, 'the game ends before the board runs out');
  }
  return shots;
}

{
  const random = seeded(99);
  for (const level of ['easy', 'normal', 'hard']) {
    for (const size of [10, 12, 15]) {
      for (const fleet of ['classic', 'six']) {
        shotsToWin(level, { size, fleet, mode: 'repeat' }, random);
      }
    }
    shotsToWin(level, { size: 11, fleet: 'six', mode: 'salvo' }, random);
  }
}

{
  const average = (level, games) => {
    const random = seeded(7);
    let total = 0;
    for (let i = 0; i < games; i++) total += shotsToWin(level, { size: 10, fleet: 'classic', mode: 'repeat' }, random);
    return total / games;
  };
  const easy = average('easy', 30);
  const normal = average('normal', 30);
  const started = Date.now();
  const hard = average('hard', 30);
  const hardMs = (Date.now() - started) / 30;
  console.log(`average shots to sink a classic fleet on 10x10: easy ${easy.toFixed(1)}, normal ${normal.toFixed(1)}, hard ${hard.toFixed(1)} (${hardMs.toFixed(0)} ms/game)`);
  assert.ok(normal < easy - 15, 'normal is clearly better than easy');
  assert.ok(hard < normal - 5, 'hard is clearly better than normal');
  assert.ok(hardMs < 1500, 'hard thinks quickly');
}

{
  // Hard on the biggest board with Leviathan still answers fast.
  const types = rules.fleetTypes('six');
  const match = rules.newMatch({ size: 15, fleet: 'six', mode: 'salvo' }, ['a', 'b'], 0);
  const started = Date.now();
  rules.chooseShots('hard', rules.targetView(match, 1), 6, Math.random);
  assert.ok(Date.now() - started < 300, 'a 6-shot hard volley on 15x15 takes under 300 ms');
  assert.ok(types.length === 6);
}

console.log('fleet-strike: all tests passed');
