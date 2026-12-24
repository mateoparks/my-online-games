// Fleet Strike rules: ships, placement, shot resolution, match bookkeeping,
// and the computer captains. No DOM here. Players are numbered, and on each
// computer player 0 is always the person sitting at it.

const GRID_MIN = 10;
const GRID_MAX = 15;
const COLUMN_LETTERS = 'ABCDEFGHIJKLMNO';

const MARK = { UNKNOWN: 0, MISS: 1, HIT: 2, SUNK: 3 };

function lineShape(length) {
  return Array.from({ length }, (_, c) => [0, c]);
}

// Cells are [row, col]. The pivot is the cell that sits under the pointer
// while you hold a ship, and the point it turns around.
const SHIP_TYPES = {
  leviathan: { id: 'leviathan', name: 'Leviathan', cells: [[0, 1], [1, 1], [1, 2], [2, 0], [2, 1], [3, 1]], pivot: [1, 1], line: 4 },
  carrier: { id: 'carrier', name: 'Carrier', cells: lineShape(5), pivot: [0, 2], line: 5 },
  battleship: { id: 'battleship', name: 'Battleship', cells: lineShape(4), pivot: [0, 1], line: 4 },
  cruiser: { id: 'cruiser', name: 'Cruiser', cells: lineShape(3), pivot: [0, 1], line: 3 },
  submarine: { id: 'submarine', name: 'Submarine', cells: lineShape(3), pivot: [0, 1], line: 3 },
  destroyer: { id: 'destroyer', name: 'Destroyer', cells: lineShape(2), pivot: [0, 0], line: 2 }
};

const FLEETS = {
  classic: { label: 'Classic (5 ships)', ships: ['carrier', 'battleship', 'cruiser', 'submarine', 'destroyer'] },
  six: { label: '6 ships (+ Leviathan)', ships: ['leviathan', 'carrier', 'battleship', 'cruiser', 'submarine', 'destroyer'] }
};

const FIRE_MODES = {
  repeat: { label: 'Repeat turn after a hit', short: 'Hit = fire again' },
  single: { label: 'One shot per turn', short: 'One shot per turn' },
  salvo: { label: 'Simultaneous fire', short: 'Simultaneous fire: one shot per ship afloat' }
};

const AI_LEVELS = {
  easy: { label: 'Easy' },
  normal: { label: 'Normal' },
  hard: { label: 'Hard' }
};

const DEFAULT_OPTIONS = { size: 10, fleet: 'classic', mode: 'repeat' };

// Clean up options from storage or from the other computer.
function normalizeOptions(raw) {
  const options = { ...DEFAULT_OPTIONS };
  if (!raw || typeof raw !== 'object') return options;
  const size = Math.round(Number(raw.size));
  if (size >= GRID_MIN && size <= GRID_MAX) options.size = size;
  if (Object.hasOwn(FLEETS, raw.fleet)) options.fleet = raw.fleet;
  if (Object.hasOwn(FIRE_MODES, raw.mode)) options.mode = raw.mode;
  return options;
}

function fleetTypes(fleet) {
  return FLEETS[fleet].ships.map(id => SHIP_TYPES[id]);
}

function cellName(row, col) {
  return `${COLUMN_LETTERS[col]}${row + 1}`;
}

// ---- Placement

// A placement is { id, row, col, rot (0-3, quarter turns clockwise), flip }.
function shipCells(type, placement) {
  const turns = ((placement.rot % 4) + 4) % 4;
  return type.cells.map(([r, c]) => {
    let dr = r - type.pivot[0];
    let dc = c - type.pivot[1];
    if (placement.flip) dc = -dc;
    for (let i = 0; i < turns; i++) [dr, dc] = [dc, -dr];
    return [placement.row + dr, placement.col + dc];
  });
}

function inBounds(cells, size) {
  return cells.every(([r, c]) => r >= 0 && c >= 0 && r < size && c < size);
}

function occupiedCells(types, placements, size, skipId) {
  const taken = new Set();
  for (const placement of placements) {
    if (placement.id === skipId) continue;
    const type = types.find(t => t.id === placement.id);
    if (!type) continue;
    for (const [r, c] of shipCells(type, placement)) taken.add(r * size + c);
  }
  return taken;
}

function canPlace(types, placements, size, placement) {
  const type = types.find(t => t.id === placement.id);
  const cells = shipCells(type, placement);
  if (!inBounds(cells, size)) return false;
  const taken = occupiedCells(types, placements, size, placement.id);
  return cells.every(([r, c]) => !taken.has(r * size + c));
}

function randomFleet(types, size, random = Math.random) {
  for (;;) {
    const placements = [];
    let ok = true;
    for (const type of types) {
      let placed = false;
      for (let tries = 0; tries < 400 && !placed; tries++) {
        const placement = {
          id: type.id,
          row: Math.floor(random() * size),
          col: Math.floor(random() * size),
          rot: Math.floor(random() * 4),
          flip: random() < 0.5
        };
        if (canPlace(types, placements, size, placement)) {
          placements.push(placement);
          placed = true;
        }
      }
      if (!placed) { ok = false; break; }
    }
    if (ok) return placements;
  }
}

// Checks a whole fleet, such as one sent by the other computer for the replay.
function validFleet(types, placements, size) {
  if (!Array.isArray(placements) || placements.length !== types.length) return false;
  const clean = [];
  for (const type of types) {
    const raw = placements.find(p => p && p.id === type.id);
    if (!raw) return false;
    const placement = {
      id: type.id,
      row: Math.round(Number(raw.row)),
      col: Math.round(Number(raw.col)),
      rot: Math.round(Number(raw.rot)) & 3,
      flip: Boolean(raw.flip)
    };
    if (!Number.isFinite(placement.row) || !Number.isFinite(placement.col)) return false;
    if (!canPlace(types, clean, size, placement)) return false;
    clean.push(placement);
  }
  return clean;
}

// Every distinct shape a ship type can take, as offsets from its top-left.
const variantCache = new Map();
function shipVariants(type) {
  if (variantCache.has(type.id)) return variantCache.get(type.id);
  const seen = new Set();
  const variants = [];
  for (const flip of [false, true]) {
    for (let rot = 0; rot < 4; rot++) {
      const cells = shipCells(type, { row: 0, col: 0, rot, flip });
      const minR = Math.min(...cells.map(c => c[0]));
      const minC = Math.min(...cells.map(c => c[1]));
      const shape = cells.map(([r, c]) => [r - minR, c - minC]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      const key = shape.map(c => c.join(',')).join(';');
      if (seen.has(key)) continue;
      seen.add(key);
      variants.push({
        cells: shape,
        height: Math.max(...shape.map(c => c[0])) + 1,
        width: Math.max(...shape.map(c => c[1])) + 1
      });
    }
  }
  variantCache.set(type.id, variants);
  return variants;
}

// ---- A fleet under fire (only ever built for fleets this computer knows)

function makeFleetBoard(types, placements, size) {
  const ships = types.map(type => {
    const placement = placements.find(p => p.id === type.id);
    return { id: type.id, name: type.name, cells: shipCells(type, placement), hits: 0 };
  });
  const owner = new Array(size * size).fill(-1);
  ships.forEach((ship, index) => ship.cells.forEach(([r, c]) => { owner[r * size + c] = index; }));
  return { size, ships, owner, shot: new Array(size * size).fill(false) };
}

function resolveShot(board, row, col) {
  const index = row * board.size + col;
  board.shot[index] = true;
  const shipIndex = board.owner[index];
  if (shipIndex < 0) return { r: row, c: col, res: 'miss' };
  const ship = board.ships[shipIndex];
  ship.hits++;
  if (ship.hits === ship.cells.length) {
    return { r: row, c: col, res: 'sunk', ship: ship.id, cells: ship.cells.map(cell => [...cell]) };
  }
  return { r: row, c: col, res: 'hit' };
}

function resolveVolley(board, shots) {
  return shots.map(([r, c]) => resolveShot(board, r, c));
}

// Shots the other computer sends must be on the board, new, and not repeated.
function validShots(board, shots, maxCount) {
  if (!Array.isArray(shots) || shots.length < 1 || shots.length > maxCount) return null;
  const seen = new Set();
  const clean = [];
  for (const shot of shots) {
    if (!Array.isArray(shot)) return null;
    const r = Math.round(Number(shot[0]));
    const c = Math.round(Number(shot[1]));
    if (!(r >= 0 && c >= 0 && r < board.size && c < board.size)) return null;
    const index = r * board.size + c;
    if (board.shot[index] || seen.has(index)) return null;
    seen.add(index);
    clean.push([r, c]);
  }
  return clean;
}

// ---- Match bookkeeping. Works only from results, so it never needs to see
// the other side's fleet.

function blankMarks(size) {
  return new Array(size * size).fill(MARK.UNKNOWN);
}

function newMatch(options, names, first) {
  const clean = normalizeOptions(options);
  const types = fleetTypes(clean.fleet);
  return {
    options: clean,
    types,
    names: [...names],
    players: names.length,
    turn: first,
    round: 1,
    marks: names.map(() => blankMarks(clean.size)),
    sunk: names.map(() => []),
    history: [],
    over: false,
    winner: null
  };
}

function applyResults(marks, sunkList, size, results) {
  for (const result of results) {
    const index = result.r * size + result.c;
    marks[index] = result.res === 'miss' ? MARK.MISS : MARK.HIT;
    if (result.res === 'sunk') {
      for (const [r, c] of result.cells) marks[r * size + c] = MARK.SUNK;
      sunkList.push({ id: result.ship, cells: result.cells });
    }
  }
}

function shipsAfloat(match, player) {
  return match.types.length - match.sunk[player].length;
}

function isDefeated(match, player) {
  return match.sunk[player].length >= match.types.length;
}

function shotsAllowed(match, player) {
  return match.options.mode === 'salvo' ? shipsAfloat(match, player) : 1;
}

function canTarget(match, target, row, col) {
  const size = match.options.size;
  return row >= 0 && col >= 0 && row < size && col < size && match.marks[target][row * size + col] === MARK.UNKNOWN;
}

function nextPlayer(match, from) {
  for (let step = 1; step <= match.players; step++) {
    const player = (from + step) % match.players;
    if (!isDefeated(match, player)) return player;
  }
  return from;
}

// A single shot in a turn-taking mode. Returns true when the shooter goes again.
function recordShot(match, shooter, target, result) {
  applyResults(match.marks[target], match.sunk[target], match.options.size, [result]);
  match.history.push({ kind: 'shot', shooter, target, results: [result] });
  if (isDefeated(match, target)) {
    const standing = [...Array(match.players).keys()].filter(p => !isDefeated(match, p));
    if (standing.length <= 1) {
      match.over = true;
      match.winner = standing.length ? standing[0] : 'draw';
      return false;
    }
  }
  const again = match.options.mode === 'repeat' && result.res !== 'miss';
  if (!again) match.turn = nextPlayer(match, shooter);
  return again;
}

// A simultaneous round: volleys is [{ shooter, target, results }].
function recordRound(match, volleys) {
  for (const volley of volleys) {
    applyResults(match.marks[volley.target], match.sunk[volley.target], match.options.size, volley.results);
  }
  match.history.push({ kind: 'round', round: match.round, volleys });
  match.round++;
  const standing = [...Array(match.players).keys()].filter(p => !isDefeated(match, p));
  if (standing.length <= 1) {
    match.over = true;
    match.winner = standing.length ? standing[0] : 'draw';
  }
}

// What the marks looked like after the first `steps` history entries.
function marksAfter(match, steps) {
  const size = match.options.size;
  const marks = match.marks.map(() => blankMarks(size));
  const sunk = match.marks.map(() => []);
  for (const entry of match.history.slice(0, steps)) {
    const volleys = entry.kind === 'round' ? entry.volleys : [entry];
    for (const volley of volleys) applyResults(marks[volley.target], sunk[volley.target], size, volley.results);
  }
  return { marks, sunk };
}

// ---- Computer captains

function randomItem(list, random) {
  return list[Math.floor(random() * list.length)];
}

function unknownCells(marks) {
  const cells = [];
  marks.forEach((mark, index) => { if (mark === MARK.UNKNOWN) cells.push(index); });
  return cells;
}

function pickEasy(view, random) {
  const cells = unknownCells(view.marks);
  return cells.length ? randomItem(cells, random) : -1;
}

const DIRECTIONS = [[-1, 0], [1, 0], [0, -1], [0, 1]];

function pickNormal(view, random) {
  const { size, marks } = view;
  const at = (r, c) => (r >= 0 && c >= 0 && r < size && c < size ? marks[r * size + c] : -1);
  const scores = new Map();
  marks.forEach((mark, index) => {
    if (mark !== MARK.HIT) return;
    const r = Math.floor(index / size);
    const c = index % size;
    for (const [dr, dc] of DIRECTIONS) {
      if (at(r + dr, c + dc) !== MARK.UNKNOWN) continue;
      // Extending a run of two hits in a row beats a lone guess.
      const score = at(r - dr, c - dc) === MARK.HIT ? 3 : 1;
      const cell = (r + dr) * size + (c + dc);
      scores.set(cell, Math.max(scores.get(cell) || 0, score));
    }
  });
  if (scores.size) {
    const best = Math.max(...scores.values());
    return randomItem([...scores].filter(([, s]) => s === best).map(([cell]) => cell), random);
  }
  // Hunting: a checkerboard spaced for the smallest ship still afloat.
  const spacing = Math.max(2, Math.min(...view.remaining.map(type => type.line)));
  const offset = view.parityOffset ?? 0;
  const parity = unknownCells(marks).filter(index => (Math.floor(index / size) + (index % size) + offset) % spacing === 0);
  if (parity.length) return randomItem(parity, random);
  return pickEasy(view, random);
}

// Counts how many ways the ships still afloat could cover each cell.
function shipDensity(view) {
  const { size, marks, remaining } = view;
  const density = new Array(size * size).fill(0);
  const hunting = !marks.includes(MARK.HIT);
  for (const type of remaining) {
    for (const variant of shipVariants(type)) {
      for (let r0 = 0; r0 + variant.height <= size; r0++) {
        for (let c0 = 0; c0 + variant.width <= size; c0++) {
          let hits = 0;
          let blocked = false;
          for (const [r, c] of variant.cells) {
            const mark = marks[(r0 + r) * size + c0 + c];
            if (mark === MARK.MISS || mark === MARK.SUNK) { blocked = true; break; }
            if (mark === MARK.HIT) hits++;
          }
          if (blocked) continue;
          // Placements through known hits are far likelier than fresh ones.
          const weight = hunting ? 1 : (hits ? 40 ** hits : 1);
          for (const [r, c] of variant.cells) {
            const index = (r0 + r) * size + c0 + c;
            if (marks[index] === MARK.UNKNOWN) density[index] += weight;
          }
        }
      }
    }
  }
  return density;
}

function pickHard(view, random) {
  const density = shipDensity(view);
  let best = 0;
  let choices = [];
  density.forEach((value, index) => {
    if (view.marks[index] !== MARK.UNKNOWN) return;
    if (value > best) { best = value; choices = [index]; } else if (value === best && best > 0) choices.push(index);
  });
  return choices.length ? randomItem(choices, random) : pickEasy(view, random);
}

const PICKERS = { easy: pickEasy, normal: pickNormal, hard: pickHard };

// Chooses `count` shots. Each pick after the first pretends the earlier ones
// missed, so a volley spreads out instead of piling onto one spot.
function chooseShots(level, view, count, random = Math.random) {
  const marks = view.marks.slice();
  const pick = PICKERS[level] || pickNormal;
  const shots = [];
  for (let i = 0; i < count; i++) {
    const index = pick({ ...view, marks }, random);
    if (index < 0) break;
    shots.push([Math.floor(index / view.size), index % view.size]);
    marks[index] = MARK.MISS;
  }
  return shots;
}

// What one player can see of another player's waters.
function targetView(match, target) {
  const sunkIds = new Set(match.sunk[target].map(s => s.id));
  return {
    size: match.options.size,
    marks: match.marks[target],
    remaining: match.types.filter(type => !sunkIds.has(type.id))
  };
}
