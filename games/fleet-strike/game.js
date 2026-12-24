// Fleet Strike page: menus, ship placement, the battle, animations, and the
// replay. Rules live in rules.js, sounds in sound.js, and online play in net.js.

const $ = id => document.getElementById(id);

const STORE_KEYS = {
  options: 'fleet-strike-options',
  level: 'fleet-strike-level',
  name: 'fleet-strike-name',
  sound: 'fleet-strike-sound',
  volume: 'fleet-strike-volume',
  anim: 'fleet-strike-anim'
};

function loadSetting(key, fallback) {
  try {
    const value = localStorage.getItem(key);
    return value === null ? fallback : JSON.parse(value);
  } catch {
    return fallback;
  }
}

function saveSetting(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode: fine */ }
}

const CAPTAINS = { easy: 'Ensign Bloop', normal: 'Captain Barnacle', hard: 'Admiral Kraken' };
const EMOJIS = ['👍', '😂', '😮', '😱', '🔥', '💥', '🎯', '😭', '🫡', '🤝'];
const ANIM_SPEED = { normal: 1, fast: 0.5, off: 0 };
const MODE_HELP = {
  repeat: 'Take turns firing one shot. A hit (or a sinking) earns another shot.',
  single: 'Take turns firing exactly one shot, hit or miss.',
  salvo: 'Both captains secretly aim one shot per ship still afloat, then all shots land at once. Lose a ship, lose a shot.'
};

const reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

const settings = {
  sound: loadSetting(STORE_KEYS.sound, true) !== false,
  volume: Number(loadSetting(STORE_KEYS.volume, 70)) || 0,
  anim: loadSetting(STORE_KEYS.anim, reducedMotion ? 'off' : 'normal')
};
if (!Object.hasOwn(ANIM_SPEED, settings.anim)) settings.anim = 'normal';

const game = {
  screen: 'menu',
  opponent: 'computer',
  level: Object.hasOwn(CAPTAINS, loadSetting(STORE_KEYS.level, 'normal')) ? loadSetting(STORE_KEYS.level, 'normal') : 'normal',
  options: normalizeOptions(loadSetting(STORE_KEYS.options, null)),
  name: String(loadSetting(STORE_KEYS.name, '') || '').slice(0, 16),
  online: { inRoom: false, connected: false, peerName: '' },
  epoch: 0,
  types: [],
  placements: [],
  lastPlacements: null,
  held: null,
  hover: null,
  ready: false,
  theyReady: false,
  match: null,
  fleetBoard: null,
  aiBoard: null,
  theirPlacements: null,
  aiParity: 0,
  busy: false,
  aims: [],
  myVolley: null,
  theirVolley: null,
  resolvingRound: false,
  fireWait: null,
  volleyWait: null,
  queue: Promise.resolve(),
  news: '',
  rematch: { me: false, them: false },
  opponentLeft: false,
  replay: null
};

const ui = { place: null, enemy: null, mine: null, replay: [null, null] };

function myName() {
  if (game.opponent === 'computer') return 'You';
  return game.name.trim() || 'Captain';
}

function possessive(name) {
  return name === 'You' ? 'Your' : `${name}'s`;
}

function theirName() {
  if (game.opponent === 'computer') return CAPTAINS[game.level];
  return game.online.peerName || 'Your friend';
}

function cleanName(value) {
  return String(value ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 16);
}

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

// Runs game steps one after another so animations and messages never overlap.
function enqueue(step) {
  game.queue = game.queue.then(step).catch(error => console.error(error));
  return game.queue;
}

function showScreen(name) {
  game.screen = name;
  for (const screen of ['menu', 'place', 'battle', 'replay']) $(`screen-${screen}`).hidden = screen !== name;
}

// ---------------------------------------------------------------- Boards

function createBoard(el, size, handlers = {}) {
  el.replaceChildren();
  el.style.setProperty('--n', size);
  const board = { el, size, cells: [], pieces: [], focus: Math.floor(size / 2) * size + Math.floor(size / 2), handlers };
  const corner = document.createElement('div');
  corner.className = 'label corner';
  el.appendChild(corner);
  for (let c = 0; c < size; c++) {
    const label = document.createElement('div');
    label.className = 'label';
    label.textContent = COLUMN_LETTERS[c];
    label.style.gridArea = `1 / ${c + 2}`;
    el.appendChild(label);
  }
  for (let r = 0; r < size; r++) {
    const label = document.createElement('div');
    label.className = 'label';
    label.textContent = String(r + 1);
    label.style.gridArea = `${r + 2} / 1`;
    el.appendChild(label);
    for (let c = 0; c < size; c++) {
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = `cell${(r + c) % 2 ? ' alt' : ''}${r ? '' : ' r0'}${c ? '' : ' c0'}`;
      cell.dataset.index = String(r * size + c);
      cell.style.gridArea = `${r + 2} / ${c + 2}`;
      cell.tabIndex = -1;
      cell.setAttribute('role', 'gridcell');
      cell.setAttribute('aria-label', cellName(r, c));
      el.appendChild(cell);
      board.cells.push(cell);
    }
  }
  board.cells[board.focus].tabIndex = 0;
  const indexOf = event => {
    const cell = event.target.closest ? event.target.closest('.cell') : null;
    return cell && cell.parentElement === el ? Number(cell.dataset.index) : -1;
  };
  el.onclick = event => {
    const index = indexOf(event);
    if (index >= 0 && board.handlers.click) { setBoardFocus(board, index, false); board.handlers.click(index); }
  };
  el.onmouseover = event => {
    const index = indexOf(event);
    if (index >= 0 && board.handlers.hover) board.handlers.hover(index);
  };
  el.onmouseleave = () => { if (board.handlers.leave) board.handlers.leave(); };
  el.oncontextmenu = event => {
    if (!board.handlers.context) return;
    event.preventDefault();
    board.handlers.context();
  };
  el.onfocusin = event => {
    const index = indexOf(event);
    if (index >= 0) {
      setBoardFocus(board, index, false);
      if (board.handlers.hover) board.handlers.hover(index);
    }
  };
  el.onkeydown = event => boardKey(board, event);
  return board;
}

function setBoardFocus(board, index, moveFocus = true) {
  board.cells[board.focus].tabIndex = -1;
  board.focus = index;
  board.cells[index].tabIndex = 0;
  if (moveFocus) board.cells[index].focus();
}

function boardKey(board, event) {
  const moves = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
  const size = board.size;
  if (moves[event.key]) {
    event.preventDefault();
    const r = Math.min(size - 1, Math.max(0, Math.floor(board.focus / size) + moves[event.key][0]));
    const c = Math.min(size - 1, Math.max(0, (board.focus % size) + moves[event.key][1]));
    setBoardFocus(board, r * size + c);
  }
  // Enter and Space reach the click handler through the cell button itself.
}

function joinClasses(cells) {
  const keys = new Set(cells.map(([r, c]) => `${r},${c}`));
  return cells.map(([r, c]) => [
    keys.has(`${r - 1},${c}`) ? 'jn' : '',
    keys.has(`${r},${c + 1}`) ? 'je' : '',
    keys.has(`${r + 1},${c}`) ? 'js' : '',
    keys.has(`${r},${c - 1}`) ? 'jw' : ''
  ].filter(Boolean).join(' '));
}

function addPiece(board, row, col, className) {
  const piece = document.createElement('div');
  piece.className = `piece ${className}`;
  piece.style.gridArea = `${row + 2} / ${col + 2}`;
  board.el.appendChild(piece);
  board.pieces.push(piece);
  return piece;
}

const MARK_CLASS = { [MARK.MISS]: 'miss', [MARK.HIT]: 'hit', [MARK.SUNK]: 'hit sunk' };
const MARK_TEXT = { [MARK.UNKNOWN]: 'open water', [MARK.MISS]: 'miss', [MARK.HIT]: 'hit', [MARK.SUNK]: 'sunk' };

// layers: { ships: [{ cells, state, name }], marks, aims: Set, recent: Set, unknownText }
function paintBoard(board, layers) {
  for (const piece of board.pieces) piece.remove();
  board.pieces = [];
  const size = board.size;
  const shipAt = new Map();
  for (const ship of layers.ships || []) {
    const joins = joinClasses(ship.cells);
    ship.cells.forEach(([r, c], i) => {
      if (r < 0 || c < 0 || r >= size || c >= size) return;
      addPiece(board, r, c, `hull ${ship.state} ${joins[i]}`);
      if (!ship.state.startsWith('ghost')) shipAt.set(r * size + c, ship.name);
    });
  }
  const marks = layers.marks;
  board.cells.forEach((cell, index) => {
    const r = Math.floor(index / size);
    const c = index % size;
    const mark = marks ? marks[index] : MARK.UNKNOWN;
    if (mark !== MARK.UNKNOWN) addPiece(board, r, c, `mark ${MARK_CLASS[mark]}`);
    const aimed = layers.aims && layers.aims.has(index);
    if (aimed) addPiece(board, r, c, 'aim');
    if (layers.recent && layers.recent.has(index)) addPiece(board, r, c, 'recent');
    cell.classList.toggle('open', mark === MARK.UNKNOWN);
    let label = `${cellName(r, c)}, ${mark === MARK.UNKNOWN && layers.unknownText ? layers.unknownText : MARK_TEXT[mark]}`;
    if (shipAt.has(index)) label += `, ${shipAt.get(index)}`;
    if (aimed) label += ', aimed';
    cell.setAttribute('aria-label', label);
  });
}

function flashMark(board, index, res) {
  const piece = addPiece(board, Math.floor(index / board.size), index % board.size, `mark ${res === 'miss' ? 'miss' : 'hit'} fresh`);
  return piece;
}

function shipPreview(type) {
  const variant = shipVariants(type).find(v => v.height === 1) || shipVariants(type)[0];
  const preview = document.createElement('span');
  preview.className = 'ship-preview';
  preview.style.setProperty('--w', variant.width);
  preview.style.setProperty('--h', variant.height);
  const joins = joinClasses(variant.cells);
  variant.cells.forEach(([r, c], i) => {
    const bit = document.createElement('span');
    bit.className = `bit ${joins[i]}`;
    bit.style.gridArea = `${r + 1} / ${c + 1}`;
    preview.appendChild(bit);
  });
  return preview;
}

// ---------------------------------------------------------------- Effects

const fx = { canvas: $('fx'), ctx: null, shells: [], particles: [], running: false, last: 0 };
fx.ctx = fx.canvas.getContext ? fx.canvas.getContext('2d') : null;

function fxResize() {
  if (!fx.ctx) return;
  const dpr = window.devicePixelRatio || 1;
  fx.canvas.width = Math.round(window.innerWidth * dpr);
  fx.canvas.height = Math.round(window.innerHeight * dpr);
  fx.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function fxStart() {
  if (fx.running || !fx.ctx) return;
  fx.running = true;
  fx.last = performance.now();
  requestAnimationFrame(fxFrame);
}

function centerOf(el) {
  const rect = el.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, size: rect.width };
}

function flyShell(from, toEl, duration) {
  if (!fx.ctx) return wait(duration);
  return new Promise(resolve => {
    fx.shells.push({ from, toEl, start: performance.now(), duration, resolve });
    fxStart();
  });
}

function spawn(particle) {
  fx.particles.push({ vx: 0, vy: 0, gravity: 0, drag: 0.98, grow: 0, ...particle, age: 0 });
}

function splashAt(point) {
  const s = point.size || 30;
  spawn({ kind: 'ring', x: point.x, y: point.y, r: s * 0.15, grow: s * 2.2, life: 0.6, color: '200,240,255' });
  for (let i = 0; i < 18; i++) {
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.6;
    const speed = s * (2 + Math.random() * 4);
    spawn({ kind: 'dot', x: point.x, y: point.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, gravity: s * 18, r: 1.5 + Math.random() * 2.5, life: 0.5 + Math.random() * 0.4, color: Math.random() < 0.5 ? '230,250,255' : '120,210,235' });
  }
}

function explodeAt(point, big = false) {
  const s = point.size || 30;
  spawn({ kind: 'flash', x: point.x, y: point.y, r: s * (big ? 2.4 : 1.3), life: big ? 0.35 : 0.22, color: '255,230,160' });
  const sparks = big ? 60 : 28;
  for (let i = 0; i < sparks; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = s * (1.5 + Math.random() * (big ? 9 : 5));
    spawn({ kind: 'dot', x: point.x, y: point.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - s * 2, gravity: s * 9, r: 1.2 + Math.random() * 2.2, life: 0.4 + Math.random() * 0.6, color: ['255,210,90', '255,140,50', '255,90,40', '255,245,200'][i % 4] });
  }
  for (let i = 0; i < (big ? 16 : 8); i++) {
    spawn({ kind: 'smoke', x: point.x + (Math.random() - 0.5) * s, y: point.y + (Math.random() - 0.5) * s * 0.5, vx: (Math.random() - 0.5) * s, vy: -s * (0.6 + Math.random()), r: s * 0.25, grow: s * (0.8 + Math.random()), life: 1.2 + Math.random() * 1.2, color: '70,70,80' });
  }
  if (big) spawn({ kind: 'ring', x: point.x, y: point.y, r: s * 0.3, grow: s * 5, life: 0.7, color: '255,190,110' });
}

function fireworkAt(point, hue) {
  for (let i = 0; i < 46; i++) {
    const angle = (i / 46) * Math.PI * 2;
    const speed = 120 + Math.random() * 90;
    spawn({ kind: 'dot', x: point.x, y: point.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, gravity: 120, drag: 0.96, r: 2 + Math.random() * 1.5, life: 1 + Math.random() * 0.5, color: hue });
  }
}

function fxFrame(now) {
  const ctx = fx.ctx;
  const dt = Math.min(0.05, (now - fx.last) / 1000);
  fx.last = now;
  ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

  for (const p of fx.particles) {
    p.age += dt;
    p.vx *= p.drag ** (dt * 60);
    p.vy = p.vy * p.drag ** (dt * 60) + p.gravity * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.r += p.grow * dt;
  }
  fx.particles = fx.particles.filter(p => p.age < p.life);
  for (const p of fx.particles) {
    const fade = 1 - p.age / p.life;
    ctx.beginPath();
    if (p.kind === 'ring') {
      ctx.strokeStyle = `rgba(${p.color},${fade * 0.8})`;
      ctx.lineWidth = 2;
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.stroke();
    } else if (p.kind === 'flash') {
      const gradient = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r);
      gradient.addColorStop(0, `rgba(${p.color},${fade})`);
      gradient.addColorStop(1, `rgba(${p.color},0)`);
      ctx.fillStyle = gradient;
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = `rgba(${p.color},${p.kind === 'smoke' ? fade * 0.35 : fade})`;
      ctx.arc(p.x, p.y, Math.max(0.5, p.r), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const landed = [];
  for (const shell of fx.shells) {
    const t = Math.min(1, (now - shell.start) / shell.duration);
    const to = centerOf(shell.toEl);
    const dx = to.x - shell.from.x;
    const dy = to.y - shell.from.y;
    const distance = Math.hypot(dx, dy);
    const lift = Math.min(260, Math.max(70, distance * 0.4)) * 4 * t * (1 - t);
    const x = shell.from.x + dx * t;
    const groundY = shell.from.y + dy * t;
    const y = groundY - lift;
    // Shadow on the water, then the glowing shell and its smoke trail.
    ctx.beginPath();
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.ellipse(x, groundY, 4 + lift * 0.02, 2 + lift * 0.01, 0, 0, Math.PI * 2);
    ctx.fill();
    const radius = 3.5 + lift * 0.012;
    const glow = ctx.createRadialGradient(x, y, 0, x, y, radius * 3);
    glow.addColorStop(0, 'rgba(255,240,190,0.95)');
    glow.addColorStop(0.35, 'rgba(255,160,60,0.6)');
    glow.addColorStop(1, 'rgba(255,120,40,0)');
    ctx.beginPath();
    ctx.fillStyle = glow;
    ctx.arc(x, y, radius * 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.fillStyle = '#2a2a30';
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
    if (Math.random() < 0.7) spawn({ kind: 'smoke', x, y, vx: 0, vy: -8, r: 2, grow: 10, life: 0.5, color: '200,200,210' });
    if (t >= 1) landed.push(shell);
  }
  fx.shells = fx.shells.filter(shell => !landed.includes(shell));
  landed.forEach(shell => shell.resolve());

  if (fx.particles.length || fx.shells.length) requestAnimationFrame(fxFrame);
  else {
    fx.running = false;
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
  }
}

function shakeBoard(board, big) {
  board.el.classList.remove('shake', 'shake-big');
  void board.el.offsetWidth;
  board.el.classList.add(big ? 'shake-big' : 'shake');
}

function myGunPoint() {
  const match = game.match;
  const sunk = new Set(match.sunk[0].map(s => s.id));
  const cells = [];
  for (const placement of game.placements) {
    if (sunk.has(placement.id)) continue;
    const type = SHIP_TYPES[placement.id];
    for (const [r, c] of shipCells(type, placement)) cells.push(r * match.options.size + c);
  }
  const el = cells.length ? ui.mine.cells[randomItem(cells, Math.random)] : ui.mine.el;
  return centerOf(el);
}

function enemyGunPoint() {
  const rect = ui.enemy.el.getBoundingClientRect();
  return { x: rect.left + rect.width * (0.15 + Math.random() * 0.7), y: rect.top - 30 };
}

async function launchShot(shooter, result) {
  const board = shooter === 0 ? ui.enemy : ui.mine;
  const index = result.r * board.size + result.c;
  const cell = board.cells[index];
  const speed = ANIM_SPEED[settings.anim];
  if (speed > 0) {
    const duration = 950 * speed;
    fleetSound.play('fire');
    fleetSound.play('whistle', duration / 1000);
    await flyShell(shooter === 0 ? myGunPoint() : enemyGunPoint(), cell, duration);
  }
  flashMark(board, index, result.res);
  const point = centerOf(cell);
  if (result.res === 'miss') {
    fleetSound.play('splash');
    if (speed > 0) splashAt(point);
  } else {
    fleetSound.play(result.res === 'sunk' ? 'sunk' : 'hit');
    if (speed > 0) {
      explodeAt(point, result.res === 'sunk');
      shakeBoard(board, result.res === 'sunk');
    }
  }
  if (speed > 0) await wait((result.res === 'sunk' ? 700 : 300) * speed);
}

// volleys: [{ shooter, results }]. Both sides' shots fly together.
function animateShots(volleys) {
  const speed = ANIM_SPEED[settings.anim];
  const flights = [];
  for (const volley of volleys) {
    volley.results.forEach((result, i) => {
      const delay = (i * 200 + (volley.shooter === 1 ? 90 : 0)) * speed;
      flights.push(wait(delay).then(() => launchShot(volley.shooter, result)));
    });
  }
  return Promise.all(flights);
}

function celebrate() {
  if (!ANIM_SPEED[settings.anim] || !ui.enemy) return;
  const rect = ui.enemy.el.getBoundingClientRect();
  const hues = ['255,210,90', '120,230,255', '255,120,160', '170,255,150', '255,255,255'];
  for (let i = 0; i < 7; i++) {
    setTimeout(() => {
      fireworkAt({ x: rect.left + rect.width * (0.15 + Math.random() * 0.7), y: rect.top + rect.height * (0.15 + Math.random() * 0.5) }, hues[i % hues.length]);
      fxStart();
      fleetSound.play('pop');
    }, i * 320);
  }
}

// ---------------------------------------------------------------- Settings

function applySettings() {
  fleetSound.setEnabled(settings.sound);
  fleetSound.setVolume(settings.volume / 100);
  $('sound-on').checked = settings.sound;
  $('volume').value = String(settings.volume);
  $('volume').disabled = !settings.sound;
  $('anim-speed').value = settings.anim;
}

$('settings-button').addEventListener('click', () => {
  applySettings();
  $('settings-dialog').showModal();
});
$('sound-on').addEventListener('change', event => {
  settings.sound = event.target.checked;
  saveSetting(STORE_KEYS.sound, settings.sound);
  applySettings();
  fleetSound.play('click');
});
$('volume').addEventListener('input', event => {
  settings.volume = Number(event.target.value);
  saveSetting(STORE_KEYS.volume, settings.volume);
  applySettings();
});
$('volume').addEventListener('change', () => fleetSound.play('hit'));
$('anim-speed').addEventListener('change', event => {
  settings.anim = Object.hasOwn(ANIM_SPEED, event.target.value) ? event.target.value : 'normal';
  saveSetting(STORE_KEYS.anim, settings.anim);
});

// ---------------------------------------------------------------- Menu and lobby

function isGuest() {
  return game.opponent === 'online' && game.online.inRoom && !fleetNet.isHost;
}

function renderMenu() {
  const online = game.opponent === 'online';
  document.querySelectorAll('input[name="opponent"]').forEach(input => {
    input.checked = input.value === game.opponent;
    input.disabled = game.online.inRoom;
  });
  $('computer-setup').hidden = online;
  $('online-setup').hidden = !online;
  $('level').value = game.level;
  $('player-name').value = game.name;
  $('fleet').value = game.options.fleet;
  $('grid-size').value = String(game.options.size);
  $('fire-mode').value = game.options.mode;
  $('mode-help').textContent = MODE_HELP[game.options.mode];
  $('rules-setup').disabled = isGuest();
  $('rules-setup').classList.toggle('from-host', isGuest());

  const inRoom = game.online.inRoom;
  $('host-game').hidden = inRoom;
  $('join-game').hidden = inRoom;
  $('join-code').hidden = inRoom;
  $('player-name').disabled = inRoom;
  document.querySelector('.or').hidden = inRoom;
  $('leave-room').hidden = !inRoom;
  $('room-code').hidden = !(inRoom && fleetNet.isHost && fleetNet.code);
  $('room-code').innerHTML = '';
  if (!$('room-code').hidden) {
    $('room-code').append('Room code: ');
    const strong = document.createElement('strong');
    strong.textContent = fleetNet.code;
    $('room-code').append(strong);
  }

  const start = $('start-game');
  if (!online) {
    start.disabled = false;
    start.textContent = 'Place your ships';
  } else if (!game.online.connected) {
    start.disabled = true;
    start.textContent = inRoom ? 'Waiting for a friend...' : 'Place your ships';
  } else if (fleetNet.isHost) {
    start.disabled = false;
    start.textContent = `Start: place ships vs ${theirName()}`;
  } else {
    start.disabled = true;
    start.textContent = `Waiting for ${theirName()} to start...`;
  }
}

function setOnlineStatus(text) {
  $('online-status').textContent = text;
}

function readOptions() {
  game.options = normalizeOptions({ size: $('grid-size').value, fleet: $('fleet').value, mode: $('fire-mode').value });
  saveSetting(STORE_KEYS.options, game.options);
  if (game.online.connected && fleetNet.isHost) fleetNet.send({ t: 'options', options: game.options });
  renderMenu();
}

for (let size = GRID_MIN; size <= GRID_MAX; size++) {
  const option = document.createElement('option');
  option.value = String(size);
  option.textContent = `${size} × ${size}`;
  $('grid-size').appendChild(option);
}

document.querySelectorAll('input[name="opponent"]').forEach(input => {
  input.addEventListener('change', () => {
    game.opponent = input.value;
    renderMenu();
  });
});
['fleet', 'grid-size', 'fire-mode'].forEach(id => $(id).addEventListener('change', readOptions));
$('level').addEventListener('change', () => {
  game.level = Object.hasOwn(CAPTAINS, $('level').value) ? $('level').value : 'normal';
  saveSetting(STORE_KEYS.level, game.level);
});
$('player-name').addEventListener('input', () => {
  game.name = cleanName($('player-name').value);
  saveSetting(STORE_KEYS.name, game.name);
});
$('join-code').addEventListener('input', () => {
  $('join-code').value = $('join-code').value.toUpperCase().replace(/[^A-Z]/g, '');
});
$('join-code').addEventListener('keydown', event => {
  if (event.key === 'Enter') $('join-game').click();
});

$('host-game').addEventListener('click', () => {
  fleetSound.play('click');
  game.online.inRoom = true;
  game.online.connected = false;
  fleetNet.host();
  renderMenu();
});
$('join-game').addEventListener('click', () => {
  const code = $('join-code').value.trim().toUpperCase();
  if (code.length !== 4) {
    setOnlineStatus('Type the 4-letter room code first.');
    fleetSound.play('error');
    return;
  }
  fleetSound.play('click');
  game.online.inRoom = true;
  game.online.connected = false;
  fleetNet.join(code);
  renderMenu();
});
$('leave-room').addEventListener('click', () => {
  leaveRoom();
  setOnlineStatus('You left the room.');
});

function leaveRoom() {
  if (game.online.connected) fleetNet.send({ t: 'bye' });
  fleetNet.leave();
  game.online = { inRoom: false, connected: false, peerName: '' };
  renderMenu();
}

$('start-game').addEventListener('click', () => {
  fleetSound.play('click');
  if (game.opponent === 'online') {
    if (!game.online.connected || !fleetNet.isHost) return;
    fleetNet.send({ t: 'place', options: game.options });
  }
  enterPlacement();
});

fleetNet.on('status', (text, failed) => {
  setOnlineStatus(text);
  if (failed && !fleetNet.connected) {
    game.online.inRoom = fleetNet.active;
    renderMenu();
  }
});

fleetNet.on('open', () => {
  game.online.connected = true;
  game.opponentLeft = false;
  fleetNet.send({ t: 'hello', name: myName() });
  if (fleetNet.isHost) {
    fleetNet.send({ t: 'options', options: game.options });
    setOnlineStatus('A friend joined! Pick the rules, then press Start.');
  } else {
    setOnlineStatus('Connected! The host is picking the rules.');
  }
  fleetSound.play('alert');
  renderMenu();
});

fleetNet.on('closed', () => opponentLeft());
fleetNet.on('message', message => handleMessage(message));

function opponentLeft() {
  if (!game.online.connected) return;
  const name = theirName();
  game.online.connected = false;
  game.online.peerName = '';
  game.opponentLeft = true;
  game.epoch++;
  if (game.fireWait) game.fireWait.resolve(null);
  if (game.volleyWait) game.volleyWait.resolve(null);
  if (!fleetNet.isHost) {
    fleetNet.leave();
    game.online.inRoom = false;
  }
  fleetSound.play('error');
  if (game.screen === 'battle' || game.screen === 'replay') {
    game.busy = false;
    if (game.screen === 'replay') closeReplay();
    showStatus(`${name} left the game.`, '');
    showGameOver(true);
  } else {
    showScreen('menu');
    setOnlineStatus(fleetNet.isHost ? `${name} left. Your room is still open for someone else.` : `${name} left the game.`);
    renderMenu();
  }
}

function protocolError() {
  console.warn('Fleet Strike: unexpected message from the other computer');
  leaveRoom();
  opponentLeftAfterError();
}

function opponentLeftAfterError() {
  game.epoch++;
  game.busy = false;
  if (game.screen === 'battle') {
    showStatus('The connection got mixed up, so the game stopped.', '');
    showGameOver(true);
  } else {
    showScreen('menu');
    setOnlineStatus('The connection got mixed up. Try a new room.');
  }
}

function handleMessage(message) {
  const type = message.t;
  if (type === 'hello') {
    game.online.peerName = cleanName(message.name) || 'Your friend';
    renderMenu();
    if (game.screen === 'battle') renderBattle();
  } else if (type === 'full') {
    leaveRoom();
    setOnlineStatus('That room already has two captains.');
  } else if (type === 'options') {
    if (fleetNet.isHost) return;
    game.options = normalizeOptions(message.options);
    renderMenu();
  } else if (type === 'place') {
    if (fleetNet.isHost) return;
    game.options = normalizeOptions(message.options);
    enterPlacement();
  } else if (type === 'ready') {
    game.theyReady = true;
    renderPlacement();
    if (fleetNet.isHost && game.ready) startHostedBattle();
  } else if (type === 'battle') {
    if (fleetNet.isHost || game.screen !== 'place') return;
    startBattle(message.hostFirst ? 1 : 0);
  } else if (type === 'fire') {
    enqueue(() => incomingFire(message));
  } else if (type === 'result') {
    if (game.fireWait) game.fireWait.resolve(message.results);
  } else if (type === 'volley') {
    enqueue(() => incomingVolley(message));
  } else if (type === 'volleyResult') {
    if (game.volleyWait) game.volleyWait.resolve(message.results);
  } else if (type === 'reveal') {
    if (!game.match) return;
    const fleet = validFleet(game.match.types, message.fleet, game.match.options.size);
    if (fleet) {
      game.theirPlacements = fleet;
      renderBattle();
      renderGameOverButtons();
    }
  } else if (type === 'emoji') {
    if (EMOJIS.includes(message.e)) showEmoji(message.e, 'them');
  } else if (type === 'rematch') {
    game.rematch.them = true;
    if (game.rematch.me) enterPlacement();
    else {
      $('rematch-status').textContent = `${theirName()} wants a rematch!`;
      fleetSound.play('alert');
    }
  } else if (type === 'bye') {
    opponentLeft();
  }
}

// ---------------------------------------------------------------- Placement

function enterPlacement() {
  game.epoch++;
  game.types = fleetTypes(game.options.fleet);
  const last = game.lastPlacements;
  game.placements = last && last.size === game.options.size && last.fleet === game.options.fleet ? last.placements.map(p => ({ ...p })) : [];
  game.held = null;
  game.hover = null;
  game.ready = false;
  game.theyReady = false;
  game.match = null;
  game.rematch = { me: false, them: false };
  game.busy = false;
  stopReplay();
  ui.place = createBoard($('place-board'), game.options.size, {
    click: placeClick,
    hover: index => { game.hover = index; renderPlacement(); },
    leave: () => { game.hover = null; renderPlacement(); },
    context: () => turnHeld('rot')
  });
  const fleet = FLEETS[game.options.fleet].label;
  const versus = game.opponent === 'computer' ? `vs ${CAPTAINS[game.level]}` : `vs ${theirName()}`;
  $('place-rules').textContent = `${versus} · ${game.options.size} × ${game.options.size} grid · ${fleet} · ${FIRE_MODES[game.options.mode].label}`;
  $('place-status').textContent = '';
  renderDock();
  renderPlacement();
  showScreen('place');
}

function heldPlacement() {
  if (!game.held || game.hover === null) return null;
  const size = game.options.size;
  return { id: game.held.id, row: Math.floor(game.hover / size), col: game.hover % size, rot: game.held.rot, flip: game.held.flip };
}

function renderPlacement() {
  if (!ui.place) return;
  const ships = game.placements.map(p => ({ cells: shipCells(SHIP_TYPES[p.id], p), state: 'afloat', name: SHIP_TYPES[p.id].name }));
  const ghost = heldPlacement();
  if (ghost) {
    const ok = canPlace(game.types, game.placements, game.options.size, ghost);
    ships.push({ cells: shipCells(SHIP_TYPES[ghost.id], ghost), state: ok ? 'ghost' : 'ghost ghost-bad', name: '' });
  }
  paintBoard(ui.place, { ships, marks: null });
  ui.place.el.classList.toggle('holding', Boolean(game.held));
  ui.place.el.classList.toggle('locked', game.ready);

  document.querySelectorAll('.dock-ship').forEach(button => {
    const id = button.dataset.id;
    button.classList.toggle('placed', game.placements.some(p => p.id === id));
    button.classList.toggle('held', Boolean(game.held && game.held.id === id));
    button.disabled = game.ready;
  });
  for (const id of ['rotate-ship', 'flip-ship']) $(id).disabled = game.ready || !game.held;
  for (const id of ['random-fleet', 'clear-fleet']) $(id).disabled = game.ready;
  const complete = game.placements.length === game.types.length && !game.held;
  $('ready').disabled = !complete || game.ready;
  $('ready').textContent = game.ready ? 'Ready ✓' : 'Ready!';

  let status = '';
  if (game.ready && game.opponent === 'online') status = game.theyReady ? 'Both fleets ready...' : `Waiting for ${theirName()} to finish placing ships...`;
  else if (game.opponent === 'online' && game.theyReady) status = `${theirName()} is ready and waiting for you!`;
  else if (game.held) status = `Placing your ${SHIP_TYPES[game.held.id].name}. R rotates, F flips, Esc puts it back.`;
  else if (!complete) status = `${game.types.length - game.placements.length} ship(s) left to place.`;
  else status = 'Fleet in position. Press Ready when you like the layout.';
  $('place-status').textContent = status;
}

function renderDock() {
  const dock = $('dock');
  dock.replaceChildren();
  for (const type of game.types) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'dock-ship';
    button.dataset.id = type.id;
    const name = document.createElement('span');
    name.className = 'dock-name';
    name.textContent = `${type.name} (${type.cells.length})`;
    const check = document.createElement('span');
    check.className = 'dock-check';
    check.setAttribute('aria-hidden', 'true');
    check.textContent = '✓';
    button.append(shipPreview(type), name, check);
    button.addEventListener('click', () => {
      pickUp(type.id);
      if (game.hover !== null) setBoardFocus(ui.place, game.hover);
    });
    item.appendChild(button);
    dock.appendChild(item);
  }
}

function placementAt(index) {
  const size = game.options.size;
  const r = Math.floor(index / size);
  const c = index % size;
  return game.placements.find(p => shipCells(SHIP_TYPES[p.id], p).some(([pr, pc]) => pr === r && pc === c));
}

function pickUp(id) {
  if (game.ready) return;
  if (game.held) {
    const sameShip = game.held.id === id;
    cancelHeld();
    if (sameShip) { renderPlacement(); return; }
  }
  const existing = game.placements.find(p => p.id === id);
  const size = game.options.size;
  game.placements = game.placements.filter(p => p.id !== id);
  game.held = { id, rot: existing ? existing.rot : 0, flip: existing ? existing.flip : false, origin: existing || null };
  if (existing) game.hover = existing.row * size + existing.col;
  else if (game.hover === null) game.hover = Math.floor(size / 2) * size + Math.floor(size / 2) - 1;
  fleetSound.play('pickup');
  renderPlacement();
}

function cancelHeld() {
  if (!game.held) return;
  if (game.held.origin) game.placements.push(game.held.origin);
  game.held = null;
}

function placeClick(index) {
  if (game.ready) return;
  game.hover = index;
  if (game.held) {
    const placement = heldPlacement();
    if (canPlace(game.types, game.placements, game.options.size, placement)) {
      game.placements.push(placement);
      game.held = null;
      fleetSound.play('place');
    } else {
      fleetSound.play('error');
    }
    renderPlacement();
    return;
  }
  const placed = placementAt(index);
  if (placed) {
    // The ghost starts exactly where the ship was, then follows the pointer.
    pickUp(placed.id);
  }
}

function turnHeld(kind) {
  if (!game.held || game.ready) return;
  if (kind === 'rot') game.held.rot = (game.held.rot + 1) % 4;
  else game.held.flip = !game.held.flip;
  fleetSound.play('click');
  renderPlacement();
}

$('rotate-ship').addEventListener('click', () => turnHeld('rot'));
$('flip-ship').addEventListener('click', () => turnHeld('flip'));
$('random-fleet').addEventListener('click', () => {
  if (game.ready) return;
  game.held = null;
  game.placements = randomFleet(game.types, game.options.size);
  fleetSound.play('place');
  renderPlacement();
});
$('clear-fleet').addEventListener('click', () => {
  if (game.ready) return;
  game.held = null;
  game.placements = [];
  fleetSound.play('click');
  renderPlacement();
});
$('ready').addEventListener('click', () => {
  if (game.placements.length !== game.types.length || game.held || game.ready) return;
  game.lastPlacements = { size: game.options.size, fleet: game.options.fleet, placements: game.placements.map(p => ({ ...p })) };
  fleetSound.play('alert');
  if (game.opponent === 'computer') {
    startBattle(Math.random() < 0.5 ? 0 : 1);
    return;
  }
  game.ready = true;
  fleetNet.send({ t: 'ready' });
  renderPlacement();
  if (fleetNet.isHost && game.theyReady) startHostedBattle();
});
$('place-leave').addEventListener('click', () => {
  if (game.opponent === 'online' && game.online.connected && !confirm('Leave this online game?')) return;
  goToMenu();
});

function startHostedBattle() {
  const hostFirst = Math.random() < 0.5;
  fleetNet.send({ t: 'battle', hostFirst });
  startBattle(hostFirst ? 0 : 1);
}

function goToMenu() {
  game.epoch++;
  game.busy = false;
  stopReplay();
  if (game.opponent === 'online') {
    leaveRoom();
    setOnlineStatus('Host a game and share the code, or type a friend\'s code to join. The host picks the rules.');
  }
  game.match = null;
  showScreen('menu');
  renderMenu();
}

// ---------------------------------------------------------------- Battle

function startBattle(first) {
  const match = newMatch(game.options, [myName(), theirName()], first);
  game.match = match;
  game.fleetBoard = makeFleetBoard(match.types, game.placements, match.options.size);
  if (game.opponent === 'computer') {
    game.theirPlacements = randomFleet(match.types, match.options.size);
    game.aiBoard = makeFleetBoard(match.types, game.theirPlacements, match.options.size);
    game.aiParity = Math.floor(Math.random() * 5);
  } else {
    game.theirPlacements = null;
    game.aiBoard = null;
  }
  game.busy = false;
  game.aims = [];
  game.myVolley = null;
  game.theirVolley = null;
  game.resolvingRound = false;
  game.fireWait = null;
  game.volleyWait = deferred();
  game.queue = Promise.resolve();
  game.rematch = { me: false, them: false };
  game.opponentLeft = false;

  ui.enemy = createBoard($('enemy-board'), match.options.size, { click: enemyClick });
  ui.mine = createBoard($('my-board'), match.options.size, {});
  $('game-over').hidden = true;
  $('battle-leave').hidden = false;
  $('emoji-bar').hidden = game.opponent !== 'online';
  $('volley-bar').hidden = match.options.mode !== 'salvo';
  showScreen('battle');

  const salvo = match.options.mode === 'salvo';
  game.news = salvo ? 'Both fleets fire at once each round.' : first === 0 ? 'Coin toss: you fire first!' : `Coin toss: ${theirName()} fires first.`;
  beginTurn();
}

function showStatus(news, prompt) {
  const status = $('status');
  status.replaceChildren();
  if (news) {
    const strong = document.createElement('strong');
    strong.className = 'news';
    strong.textContent = news;
    status.append(strong, ' ');
  }
  if (prompt) {
    const span = document.createElement('span');
    span.textContent = prompt;
    status.append(span);
  }
}

function volleyNeed() {
  const match = game.match;
  return Math.min(shotsAllowed(match, 0), unknownCells(match.marks[1]).length);
}

function canFire() {
  const match = game.match;
  if (!match || match.over || game.busy || game.opponentLeft) return false;
  return match.options.mode === 'salvo' ? !game.myVolley : match.turn === 0;
}

function beginTurn() {
  const match = game.match;
  if (!match || match.over) return;
  let prompt;
  if (match.options.mode === 'salvo') {
    if (game.myVolley) prompt = `Volley locked in. Waiting for ${theirName()}...`;
    else {
      const need = volleyNeed();
      prompt = `Round ${match.round}: aim ${need} shot${need === 1 ? '' : 's'} (one per ship afloat), then fire!`;
    }
  } else if (match.turn === 0) {
    prompt = 'Your turn: pick a target in enemy waters.';
    if (game.opponent === 'online') fleetSound.play('aim');
  } else {
    prompt = `${theirName()} is aiming...`;
    if (game.opponent === 'computer') scheduleComputerTurn();
  }
  showStatus(game.news, prompt);
  renderBattle();
}

function recentCells(target) {
  const entry = game.match.history[game.match.history.length - 1];
  const recent = new Set();
  if (!entry) return recent;
  const size = game.match.options.size;
  const volleys = entry.kind === 'round' ? entry.volleys : [entry];
  for (const volley of volleys) {
    if (volley.target === target) volley.results.forEach(result => recent.add(result.r * size + result.c));
  }
  return recent;
}

function placementsWithState(placements, sunkList, revealedState) {
  const sunk = new Set(sunkList.map(s => s.id));
  return placements.map(p => ({ cells: shipCells(SHIP_TYPES[p.id], p), state: sunk.has(p.id) ? 'sunk' : revealedState, name: SHIP_TYPES[p.id].name }));
}

function renderBattle() {
  const match = game.match;
  if (!match || !ui.enemy) return;
  const size = match.options.size;

  let enemyShips;
  if (match.over && game.theirPlacements) enemyShips = placementsWithState(game.theirPlacements, match.sunk[1], 'revealed');
  else enemyShips = match.sunk[1].map(s => ({ cells: s.cells, state: 'sunk', name: SHIP_TYPES[s.id].name }));
  const aims = new Set(game.myVolley ? game.myVolley.map(([r, c]) => r * size + c) : game.aims);
  paintBoard(ui.enemy, { ships: enemyShips, marks: match.marks[1], aims, recent: recentCells(1), unknownText: 'open water, click to fire' });
  paintBoard(ui.mine, { ships: placementsWithState(game.placements, match.sunk[0], 'afloat'), marks: match.marks[0], recent: recentCells(0) });

  const armed = canFire();
  ui.enemy.el.classList.toggle('armed', armed);
  ui.enemy.el.closest('.side').classList.toggle('active', armed);
  ui.mine.el.closest('.side').classList.toggle('active', !match.over && match.options.mode !== 'salvo' && match.turn === 1);
  $('enemy-title').textContent = `${theirName()}'s waters`;
  $('my-title').textContent = game.opponent === 'computer' ? 'Your fleet' : `Your fleet (${myName()})`;
  renderFleetList($('enemy-fleet'), 1);
  renderFleetList($('my-fleet'), 0);

  if (match.options.mode === 'salvo') {
    const need = volleyNeed();
    const aimed = game.myVolley ? game.myVolley.length : game.aims.length;
    $('volley-count').textContent = game.myVolley ? `${aimed} shot${aimed === 1 ? '' : 's'} locked in` : `Aimed ${aimed} of ${need}`;
    $('fire-volley').disabled = !armed || game.aims.length !== need || need === 0;
    $('clear-volley').disabled = !armed || !game.aims.length;
    $('volley-bar').hidden = match.over;
  }
}

function renderFleetList(list, player) {
  const match = game.match;
  const size = match.options.size;
  const sunk = new Set(match.sunk[player].map(s => s.id));
  list.replaceChildren();
  for (const type of match.types) {
    const item = document.createElement('li');
    item.classList.toggle('sunk', sunk.has(type.id));
    const name = document.createElement('span');
    name.textContent = type.name;
    const pips = document.createElement('span');
    pips.className = 'pips';
    let damage = sunk.has(type.id) ? type.cells.length : 0;
    if (player === 0 && !sunk.has(type.id)) {
      const placement = game.placements.find(p => p.id === type.id);
      damage = shipCells(type, placement).filter(([r, c]) => match.marks[0][r * size + c] !== MARK.UNKNOWN).length;
    }
    for (let i = 0; i < type.cells.length; i++) {
      const pip = document.createElement('span');
      pip.className = i < damage ? 'pip damaged' : 'pip';
      pips.appendChild(pip);
    }
    item.append(name, pips);
    item.setAttribute('aria-label', `${type.name}: ${sunk.has(type.id) ? 'sunk' : player === 0 && damage ? `${damage} hit` : 'afloat'}`);
    list.appendChild(item);
  }
}

function enemyClick(index) {
  const match = game.match;
  if (!match) return;
  if (!canFire()) {
    if (!match.over) fleetSound.play('error');
    return;
  }
  const size = match.options.size;
  const r = Math.floor(index / size);
  const c = index % size;
  if (!canTarget(match, 1, r, c)) {
    fleetSound.play('error');
    return;
  }
  if (match.options.mode === 'salvo') {
    const at = game.aims.indexOf(index);
    if (at >= 0) game.aims.splice(at, 1);
    else if (game.aims.length < volleyNeed()) game.aims.push(index);
    else { fleetSound.play('error'); return; }
    fleetSound.play('aim');
    beginTurn();
    return;
  }
  fireSingle(r, c);
}

function shipNameAt(r, c) {
  const index = game.fleetBoard.owner[r * game.fleetBoard.size + c];
  return index >= 0 ? game.fleetBoard.ships[index].name : '';
}

function describeShot(shooter, result) {
  const where = cellName(result.r, result.c);
  if (shooter === 0) {
    if (result.res === 'miss') return `Miss at ${where}.`;
    if (result.res === 'hit') return `Hit at ${where}!`;
    return `You sank their ${SHIP_TYPES[result.ship].name}!`;
  }
  const name = theirName();
  if (result.res === 'miss') return `${name} missed at ${where}.`;
  if (result.res === 'hit') return `${name} hit your ${shipNameAt(result.r, result.c)} at ${where}!`;
  return `${name} sank your ${SHIP_TYPES[result.ship].name}!`;
}

// Checks results the other computer sent back for our shots.
function cleanResults(results, shots) {
  const match = game.match;
  if (!Array.isArray(results) || results.length !== shots.length) return null;
  const sunkAlready = new Set(match.sunk[1].map(s => s.id));
  const clean = [];
  for (let i = 0; i < shots.length; i++) {
    const result = results[i];
    if (!result || result.r !== shots[i][0] || result.c !== shots[i][1]) return null;
    if (result.res === 'miss' || result.res === 'hit') {
      clean.push({ r: result.r, c: result.c, res: result.res });
      continue;
    }
    if (result.res !== 'sunk') return null;
    const type = match.types.find(t => t.id === result.ship);
    if (!type || sunkAlready.has(type.id) || !Array.isArray(result.cells) || result.cells.length !== type.cells.length) return null;
    const cells = [];
    for (const cell of result.cells) {
      if (!Array.isArray(cell)) return null;
      const [r, c] = cell.map(Number);
      if (!(Number.isInteger(r) && Number.isInteger(c) && r >= 0 && c >= 0 && r < match.options.size && c < match.options.size)) return null;
      cells.push([r, c]);
    }
    sunkAlready.add(type.id);
    clean.push({ r: result.r, c: result.c, res: 'sunk', ship: type.id, cells });
  }
  return clean;
}

function fireSingle(r, c) {
  game.busy = true;
  renderBattle();
  enqueue(async () => {
    const epoch = game.epoch;
    const shots = [[r, c]];
    let results;
    if (game.opponent === 'computer') {
      results = resolveVolley(game.aiBoard, shots);
    } else {
      game.fireWait = deferred();
      fleetNet.send({ t: 'fire', shots });
      const raw = await game.fireWait.promise;
      game.fireWait = null;
      if (epoch !== game.epoch) return;
      results = cleanResults(raw, shots);
      if (!results) { protocolError(); return; }
    }
    await animateShots([{ shooter: 0, results }]);
    if (epoch !== game.epoch) return;
    const again = recordShot(game.match, 0, 1, results[0]);
    game.news = describeShot(0, results[0]) + (again && !game.match.over ? ' Fire again!' : '');
    game.busy = false;
    afterShot();
  });
}

function scheduleComputerTurn() {
  const epoch = game.epoch;
  const speed = ANIM_SPEED[settings.anim];
  const thinking = (500 + Math.random() * 500) * (speed || 0.4);
  game.busy = true;
  setTimeout(() => {
    if (epoch !== game.epoch) return;
    enqueue(() => computerTurn(epoch));
  }, thinking);
}

async function computerTurn(epoch) {
  const match = game.match;
  if (epoch !== game.epoch || !match || match.over || match.turn !== 1) { game.busy = false; return; }
  const view = { ...targetView(match, 0), parityOffset: game.aiParity };
  const shots = chooseShots(game.level, view, 1);
  const results = resolveVolley(game.fleetBoard, shots);
  await animateShots([{ shooter: 1, results }]);
  if (epoch !== game.epoch) return;
  const again = recordShot(match, 1, 0, results[0]);
  game.news = describeShot(1, results[0]) + (again && !match.over ? ` ${theirName()} fires again...` : '');
  game.busy = false;
  afterShot();
}

async function incomingFire(message) {
  const match = game.match;
  if (!match || game.screen !== 'battle') return;
  if (match.over || match.options.mode === 'salvo' || match.turn !== 1) { protocolError(); return; }
  const epoch = game.epoch;
  const shots = validShots(game.fleetBoard, message.shots, 1);
  if (!shots) { protocolError(); return; }
  const results = resolveVolley(game.fleetBoard, shots);
  fleetNet.send({ t: 'result', results });
  game.busy = true;
  renderBattle();
  await animateShots([{ shooter: 1, results }]);
  if (epoch !== game.epoch) return;
  const again = recordShot(match, 1, 0, results[0]);
  game.news = describeShot(1, results[0]) + (again && !match.over ? ` ${theirName()} fires again...` : '');
  game.busy = false;
  afterShot();
}

function afterShot() {
  if (game.match.over) endGame();
  else beginTurn();
}

// ---- Simultaneous fire

$('fire-volley').addEventListener('click', () => {
  const match = game.match;
  if (!match || !canFire() || game.aims.length !== volleyNeed()) return;
  const size = match.options.size;
  game.myVolley = game.aims.map(index => [Math.floor(index / size), index % size]);
  game.aims = [];
  fleetSound.play('click');
  if (game.opponent === 'computer') {
    const view = { ...targetView(match, 0), parityOffset: game.aiParity };
    game.theirVolley = chooseShots(game.level, view, shotsAllowed(match, 1));
  } else {
    fleetNet.send({ t: 'volley', shots: game.myVolley });
  }
  beginTurn();
  tryResolveRound();
});

$('clear-volley').addEventListener('click', () => {
  game.aims = [];
  fleetSound.play('click');
  beginTurn();
});

async function incomingVolley(message) {
  const match = game.match;
  if (!match || game.screen !== 'battle') return;
  if (match.over || match.options.mode !== 'salvo' || game.theirVolley) { protocolError(); return; }
  const allowed = shotsAllowed(match, 1);
  const shots = validShots(game.fleetBoard, message.shots, allowed);
  if (!shots || shots.length < Math.min(allowed, unknownCells(match.marks[0]).length)) { protocolError(); return; }
  game.theirVolley = shots;
  if (!game.myVolley) {
    game.news = `${theirName()} has locked in a volley!`;
    fleetSound.play('alert');
    beginTurn();
  }
  tryResolveRound();
}

function tryResolveRound() {
  if (!game.myVolley || !game.theirVolley || game.resolvingRound) return;
  game.resolvingRound = true;
  game.busy = true;
  enqueue(async () => {
    const epoch = game.epoch;
    const match = game.match;
    const incoming = resolveVolley(game.fleetBoard, game.theirVolley);
    let outgoing;
    if (game.opponent === 'computer') {
      outgoing = resolveVolley(game.aiBoard, game.myVolley);
    } else {
      fleetNet.send({ t: 'volleyResult', results: incoming });
      const raw = await game.volleyWait.promise;
      if (epoch !== game.epoch) return;
      outgoing = cleanResults(raw, game.myVolley);
      if (!outgoing) { protocolError(); return; }
    }
    game.news = '';
    showStatus('', 'Incoming!');
    await animateShots([{ shooter: 0, results: outgoing }, { shooter: 1, results: incoming }]);
    if (epoch !== game.epoch) return;
    recordRound(match, [{ shooter: 0, target: 1, results: outgoing }, { shooter: 1, target: 0, results: incoming }]);
    game.news = describeRound(outgoing, incoming);
    game.myVolley = null;
    game.theirVolley = null;
    game.volleyWait = deferred();
    game.resolvingRound = false;
    game.busy = false;
    afterShot();
  });
}

function volleySummary(results) {
  const hits = results.filter(r => r.res !== 'miss').length;
  const sunk = results.filter(r => r.res === 'sunk').map(r => SHIP_TYPES[r.ship].name);
  return { hits, sunk };
}

function describeRound(outgoing, incoming) {
  const mine = volleySummary(outgoing);
  const theirs = volleySummary(incoming);
  let text = `You hit ${mine.hits} of ${outgoing.length}`;
  if (mine.sunk.length) text += ` and sank their ${mine.sunk.join(' and ')}`;
  text += `. ${theirName()} hit ${theirs.hits} of ${incoming.length}`;
  if (theirs.sunk.length) text += ` and sank your ${theirs.sunk.join(' and ')}`;
  return `${text}.`;
}

// ---------------------------------------------------------------- Game over

function shotStats(player) {
  let shots = 0;
  let hits = 0;
  for (const entry of game.match.history) {
    const volleys = entry.kind === 'round' ? entry.volleys : [entry];
    for (const volley of volleys) {
      if (volley.shooter !== player) continue;
      shots += volley.results.length;
      hits += volley.results.filter(r => r.res !== 'miss').length;
    }
  }
  return { shots, hits, accuracy: shots ? Math.round((hits / shots) * 100) : 0 };
}

function endGame() {
  const match = game.match;
  game.busy = false;
  if (game.opponent === 'online') fleetNet.send({ t: 'reveal', fleet: game.placements });
  const stats = shotStats(0);
  let title;
  let detail;
  if (match.winner === 0) {
    title = '🏆 Victory!';
    detail = `You sank ${theirName()}'s whole fleet with ${stats.shots} shots (${stats.accuracy}% hits).`;
    fleetSound.play('win');
    celebrate();
  } else if (match.winner === 1) {
    title = '💀 Defeated';
    detail = `${theirName()} sank your fleet. You fired ${stats.shots} shots (${stats.accuracy}% hits).`;
    fleetSound.play('lose');
  } else {
    title = '🤝 Draw!';
    detail = 'Both fleets went down in the same round!';
    fleetSound.play('draw');
  }
  showStatus(game.news, '');
  $('over-title').textContent = title;
  $('over-detail').textContent = detail;
  showGameOver(false);
  renderBattle();
  setTimeout(() => $('game-over').scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'nearest' }), 400);
}

function showGameOver(abandoned) {
  $('game-over').hidden = false;
  $('battle-leave').hidden = true;
  $('volley-bar').hidden = true;
  $('rematch-status').textContent = '';
  if (abandoned) {
    if (!game.match || !game.match.over) {
      $('over-title').textContent = 'Game stopped';
      $('over-detail').textContent = '';
    }
    $('emoji-bar').hidden = true;
  }
  renderGameOverButtons();
  if (game.screen === 'battle') renderBattle();
}

function renderGameOverButtons() {
  const match = game.match;
  const finished = Boolean(match && match.over);
  $('watch-replay').hidden = !finished;
  $('watch-replay').disabled = !game.theirPlacements;
  $('watch-replay').textContent = game.theirPlacements ? '▶ Watch the replay' : 'Replay loading...';
  const canRematch = game.opponent === 'computer' || (game.online.connected && !game.opponentLeft);
  $('rematch').hidden = !finished || !canRematch;
  $('rematch').disabled = game.rematch.me;
}

$('rematch').addEventListener('click', () => {
  fleetSound.play('click');
  if (game.opponent === 'computer') { enterPlacement(); return; }
  game.rematch.me = true;
  fleetNet.send({ t: 'rematch' });
  if (game.rematch.them) enterPlacement();
  else {
    $('rematch-status').textContent = `Waiting for ${theirName()} to accept...`;
    renderGameOverButtons();
  }
});
$('to-menu').addEventListener('click', () => {
  fleetSound.play('click');
  goToMenu();
});
$('battle-leave').addEventListener('click', () => {
  if (!confirm('Leave this battle? It will count as giving up.')) return;
  goToMenu();
});

// ---------------------------------------------------------------- Replay

$('watch-replay').addEventListener('click', openReplay);
$('replay-close').addEventListener('click', closeReplay);

function openReplay() {
  const match = game.match;
  if (!match || !game.theirPlacements) return;
  fleetSound.play('click');
  const size = match.options.size;
  ui.replay = [createBoard($('replay-board-0'), size, {}), createBoard($('replay-board-1'), size, {})];
  $('replay-title-0').textContent = `${possessive(myName())} fleet`;
  $('replay-title-1').textContent = `${theirName()}'s fleet`;
  game.replay = { step: 0, timer: null };
  $('replay-slider').max = String(match.history.length);
  showScreen('replay');
  renderReplay();
  playReplay(true);
}

function closeReplay() {
  stopReplay();
  if (game.match) {
    showScreen('battle');
    renderBattle();
  }
}

function stopReplay() {
  if (game.replay && game.replay.timer) clearInterval(game.replay.timer);
  if (game.replay) game.replay.timer = null;
  $('replay-play').textContent = '▶';
  $('replay-play').setAttribute('aria-label', 'Play');
}

function playReplay(on) {
  stopReplay();
  if (!on || !game.replay) return;
  if (game.replay.step >= game.match.history.length) game.replay.step = 0;
  $('replay-play').textContent = '⏸';
  $('replay-play').setAttribute('aria-label', 'Pause');
  const speed = ANIM_SPEED[settings.anim] || 0.5;
  game.replay.timer = setInterval(() => {
    if (game.replay.step >= game.match.history.length) { stopReplay(); return; }
    replayStep(game.replay.step + 1, true);
  }, 1100 * speed);
}

function replayStep(step, withSound) {
  const total = game.match.history.length;
  game.replay.step = Math.max(0, Math.min(total, step));
  renderReplay();
  if (withSound && game.replay.step > 0) {
    const entry = game.match.history[game.replay.step - 1];
    const results = (entry.kind === 'round' ? entry.volleys : [entry]).flatMap(v => v.results);
    if (results.some(r => r.res === 'sunk')) fleetSound.play('sunk');
    else if (results.some(r => r.res === 'hit')) fleetSound.play('hit');
    else fleetSound.play('splash');
  }
}

function describeEntry(entry, step) {
  const names = [myName(), theirName()];
  if (!entry) return 'The start: both fleets in position.';
  if (entry.kind === 'shot') {
    const result = entry.results[0];
    const what = result.res === 'miss' ? 'miss' : result.res === 'hit' ? 'hit!' : `sank the ${SHIP_TYPES[result.ship].name}!`;
    return `Shot ${step}: ${names[entry.shooter]} ${names[entry.shooter] === 'You' ? 'fire' : 'fires'} at ${cellName(result.r, result.c)}: ${what}`;
  }
  const parts = entry.volleys.map(volley => {
    const summary = volleySummary(volley.results);
    let text = `${names[volley.shooter]} hit ${summary.hits} of ${volley.results.length}`;
    if (summary.sunk.length) text += ` (sank ${summary.sunk.join(', ')})`;
    return text;
  });
  return `Round ${entry.round}: ${parts.join(' · ')}`;
}

function renderReplay() {
  const match = game.match;
  const step = game.replay.step;
  const size = match.options.size;
  const { marks, sunk } = marksAfter(match, step);
  const entry = match.history[step - 1];
  const recent = [new Set(), new Set()];
  if (entry) {
    for (const volley of entry.kind === 'round' ? entry.volleys : [entry]) {
      volley.results.forEach(result => recent[volley.target].add(result.r * size + result.c));
    }
  }
  const fleets = [game.placements, game.theirPlacements];
  ui.replay.forEach((board, player) => {
    paintBoard(board, { ships: placementsWithState(fleets[player], sunk[player], 'afloat'), marks: marks[player], recent: recent[player] });
  });
  $('replay-label').textContent = describeEntry(entry, step);
  $('replay-slider').value = String(step);
  $('replay-slider').setAttribute('aria-valuetext', `${step} of ${match.history.length}`);
}

$('replay-start').addEventListener('click', () => { stopReplay(); replayStep(0); });
$('replay-back').addEventListener('click', () => { stopReplay(); replayStep(game.replay.step - 1); });
$('replay-next').addEventListener('click', () => { stopReplay(); replayStep(game.replay.step + 1, true); });
$('replay-end').addEventListener('click', () => { stopReplay(); replayStep(game.match.history.length); });
$('replay-play').addEventListener('click', () => playReplay(!game.replay.timer));
$('replay-slider').addEventListener('input', () => { stopReplay(); replayStep(Number($('replay-slider').value)); });

// ---------------------------------------------------------------- Reactions

let lastEmojiAt = 0;
EMOJIS.forEach(emoji => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'emoji-button';
  button.textContent = emoji;
  button.setAttribute('aria-label', `Send ${emoji}`);
  button.addEventListener('click', () => {
    const now = Date.now();
    if (now - lastEmojiAt < 700 || !game.online.connected) return;
    lastEmojiAt = now;
    fleetNet.send({ t: 'emoji', e: emoji });
    showEmoji(emoji, 'me');
  });
  $('emoji-bar').appendChild(button);
});

function showEmoji(emoji, who) {
  const anchor = who === 'me' ? $('my-board') : $('enemy-board');
  if (game.screen !== 'battle' || !anchor) return;
  const rect = anchor.getBoundingClientRect();
  const float = document.createElement('div');
  float.className = `emoji-float ${who}`;
  float.textContent = emoji;
  float.style.left = `${rect.left + rect.width * (0.2 + Math.random() * 0.6)}px`;
  float.style.top = `${rect.top + rect.height * 0.7}px`;
  float.setAttribute('aria-hidden', 'true');
  document.body.appendChild(float);
  float.addEventListener('animationend', () => float.remove());
  fleetSound.play('pop');
}

// ---------------------------------------------------------------- Keyboard

document.addEventListener('keydown', event => {
  if ($('settings-dialog').open) return;
  const typing = event.target && (event.target.tagName === 'INPUT' || event.target.tagName === 'SELECT');
  if (game.screen === 'place' && !typing && !event.ctrlKey && !event.metaKey && !event.altKey) {
    const key = event.key.toLowerCase();
    if (key === 'r') turnHeld('rot');
    else if (key === 'f') turnHeld('flip');
    else if (key === 'escape' && game.held) {
      cancelHeld();
      fleetSound.play('click');
      renderPlacement();
    }
  } else if (game.screen === 'replay' && !typing) {
    if (event.key === 'ArrowRight') { stopReplay(); replayStep(game.replay.step + 1, true); event.preventDefault(); }
    else if (event.key === 'ArrowLeft') { stopReplay(); replayStep(game.replay.step - 1); event.preventDefault(); }
    else if (event.key === 'Home') { stopReplay(); replayStep(0); event.preventDefault(); }
    else if (event.key === 'End') { stopReplay(); replayStep(game.match.history.length); event.preventDefault(); }
    else if (event.key === ' ' && event.target.tagName !== 'BUTTON') { playReplay(!game.replay.timer); event.preventDefault(); }
  } else if (game.screen === 'battle' && event.key === 'Enter' && !typing && game.match && game.match.options.mode === 'salvo' && !$('fire-volley').disabled && event.target.tagName !== 'BUTTON') {
    $('fire-volley').click();
  }
});

window.addEventListener('resize', fxResize);
window.addEventListener('beforeunload', () => { if (game.online.connected) fleetNet.send({ t: 'bye' }); });

fxResize();
applySettings();
renderMenu();
