// Fleet Strike online play over PeerJS (WebRTC). PeerJS's free cloud server
// only introduces the two browsers; game messages then go straight between
// them. The host's peer id is "fleetstrike-" plus a 4-letter room code.
const fleetNet = (() => {
  const PREFIX = 'fleetstrike-';
  const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const handlers = { status() {}, open() {}, message() {}, closed() {} };
  let peer = null;
  let conn = null;
  let host = false;
  let code = '';
  let joinTimer = null;

  function makeCode() {
    return Array.from({ length: 4 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join('');
  }

  function reset() {
    clearTimeout(joinTimer);
    const old = peer;
    peer = null;
    conn = null;
    host = false;
    code = '';
    if (old) { try { old.destroy(); } catch { /* already gone */ } }
  }

  function attach(connection) {
    connection.on('open', () => {
      if (conn && conn.open) { connection.close(); return; }
      clearTimeout(joinTimer);
      conn = connection;
      handlers.open();
    });
    connection.on('data', data => {
      if (connection === conn && data && typeof data === 'object' && typeof data.t === 'string') handlers.message(data);
    });
    connection.on('close', () => {
      if (connection !== conn) return;
      conn = null;
      handlers.closed();
    });
    connection.on('error', () => {});
  }

  function errorText(type) {
    if (type === 'peer-unavailable') return 'No game with that code. Check the letters and try again.';
    if (type === 'browser-incompatible') return "This browser can't play online.";
    if (type === 'network' || type === 'server-error' || type === 'socket-error' || type === 'socket-closed') {
      return "Couldn't reach the matchmaking server. Check your internet connection.";
    }
    return `Connection problem (${type}).`;
  }

  function start(asHost, joinCode, attempt = 0) {
    if (typeof Peer === 'undefined') {
      handlers.status("Online play isn't available (the connection library didn't load).", true);
      return;
    }
    reset();
    host = asHost;
    code = asHost ? makeCode() : joinCode;
    const created = asHost ? new Peer(PREFIX + code) : new Peer();
    peer = created;
    handlers.status(asHost ? 'Opening a room...' : `Joining room ${code}...`);
    created.on('open', () => {
      if (created !== peer) return;
      if (asHost) {
        handlers.status(`Room ${code} is open. Tell your friend the code!`);
        return;
      }
      handlers.status(`Found the matchmaking server. Connecting to room ${code}...`);
      connectToHost(created, 0);
    });
    if (asHost) {
      created.on('connection', incoming => {
        if (conn && conn.open) {
          incoming.on('open', () => { incoming.send({ t: 'full' }); setTimeout(() => incoming.close(), 300); });
          return;
        }
        attach(incoming);
      });
    }
    created.on('error', error => {
      if (created !== peer) return;
      if (error.type === 'unavailable-id' && asHost && attempt < 4) { start(true, '', attempt + 1); return; }
      handlers.status(errorText(error.type), true);
      if (!conn) reset();
    });
  }

  // The first try sometimes stalls on the free server, so try a few times.
  function connectToHost(created, attempt) {
    attach(created.connect(PREFIX + code, { reliable: true }));
    joinTimer = setTimeout(() => {
      if (created !== peer || conn) return;
      if (attempt < 2) {
        handlers.status(`Still connecting to room ${code}...`);
        connectToHost(created, attempt + 1);
      } else {
        handlers.status(`Couldn't connect to room ${code}. Check the code, or ask your friend to host a new room.`, true);
        reset();
      }
    }, 8000);
  }

  return {
    on(name, handler) { handlers[name] = handler; },
    host() { start(true, ''); },
    join(joinCode) { start(false, joinCode.trim().toUpperCase()); },
    send(message) { if (conn && conn.open) conn.send(message); },
    leave() { reset(); },
    get isHost() { return host; },
    get code() { return code; },
    get connected() { return Boolean(conn && conn.open); },
    get active() { return Boolean(peer); }
  };
})();
