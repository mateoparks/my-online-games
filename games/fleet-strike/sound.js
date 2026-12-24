// Fleet Strike sound effects, made on the fly with the Web Audio API (no files).
const fleetSound = (() => {
  let context = null;
  let master = null;
  let noiseBuffer = null;
  let enabled = true;
  let volume = 0.7;

  function ready() {
    if (!enabled) return null;
    if (!context) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return null;
      context = new AudioContextClass();
      master = context.createGain();
      master.gain.value = volume;
      master.connect(context.destination);
      noiseBuffer = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    if (context.state === 'suspended') context.resume();
    return context;
  }

  function envelope(gainNode, start, peak, duration, attack = 0.005) {
    gainNode.gain.setValueAtTime(0.0001, start);
    gainNode.gain.exponentialRampToValueAtTime(peak, start + attack);
    gainNode.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  }

  function tone({ from, to = from, duration, type = 'sine', gain = 0.3, delay = 0 }) {
    const ctx = ready();
    if (!ctx) return;
    const start = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, start);
    osc.frequency.exponentialRampToValueAtTime(Math.max(to, 1), start + duration);
    envelope(amp, start, gain, duration);
    osc.connect(amp).connect(master);
    osc.start(start);
    osc.stop(start + duration + 0.05);
  }

  function noise({ duration, from = 2000, to = 200, gain = 0.4, delay = 0, filter = 'lowpass', attack = 0.005, q = 1 }) {
    const ctx = ready();
    if (!ctx) return;
    const start = ctx.currentTime + delay;
    const source = ctx.createBufferSource();
    source.buffer = noiseBuffer;
    const shaper = ctx.createBiquadFilter();
    shaper.type = filter;
    shaper.Q.value = q;
    shaper.frequency.setValueAtTime(from, start);
    shaper.frequency.exponentialRampToValueAtTime(Math.max(to, 20), start + duration);
    const amp = ctx.createGain();
    envelope(amp, start, gain, duration, attack);
    source.connect(shaper).connect(amp).connect(master);
    source.start(start, Math.random());
    source.stop(start + duration + 0.05);
  }

  const effects = {
    fire() {
      tone({ from: 140, to: 38, duration: 0.3, gain: 0.7 });
      noise({ duration: 0.22, from: 1600, to: 150, gain: 0.45 });
    },
    whistle(seconds = 0.9) {
      tone({ from: 1500, to: 520, duration: Math.max(0.15, seconds), gain: 0.05, delay: 0.05 });
    },
    splash() {
      noise({ duration: 0.7, from: 3200, to: 300, gain: 0.35, filter: 'bandpass', attack: 0.01, q: 0.7 });
      tone({ from: 420, to: 90, duration: 0.18, gain: 0.12 });
      noise({ duration: 0.4, from: 5000, to: 1500, gain: 0.08, delay: 0.25, filter: 'highpass' });
    },
    hit() {
      tone({ from: 110, to: 30, duration: 0.7, gain: 0.9 });
      noise({ duration: 0.9, from: 2400, to: 90, gain: 0.8 });
      tone({ from: 260, to: 60, duration: 0.25, type: 'square', gain: 0.08 });
    },
    sunk() {
      effects.hit();
      noise({ duration: 1.8, from: 500, to: 50, gain: 0.6, delay: 0.25, attack: 0.2 });
      tone({ from: 330, to: 110, duration: 1.2, type: 'triangle', gain: 0.12, delay: 0.45 });
      tone({ from: 220, to: 70, duration: 1.4, type: 'triangle', gain: 0.1, delay: 0.75 });
    },
    win() {
      [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone({ from: f, duration: i === 5 ? 0.7 : 0.18, type: 'triangle', gain: 0.22, delay: i * 0.14 }));
    },
    lose() {
      [392, 311, 262, 196].forEach((f, i) => tone({ from: f, to: f * 0.97, duration: i === 3 ? 0.9 : 0.32, type: 'triangle', gain: 0.2, delay: i * 0.3 }));
    },
    draw() {
      [392, 392, 523, 392].forEach((f, i) => tone({ from: f, duration: 0.25, type: 'triangle', gain: 0.18, delay: i * 0.22 }));
    },
    pop() { tone({ from: 600, to: 1300, duration: 0.09, gain: 0.25 }); },
    click() { tone({ from: 900, to: 650, duration: 0.05, type: 'triangle', gain: 0.12 }); },
    pickup() { tone({ from: 330, to: 520, duration: 0.09, type: 'triangle', gain: 0.18 }); },
    place() { tone({ from: 260, to: 170, duration: 0.12, type: 'triangle', gain: 0.25 }); noise({ duration: 0.12, from: 900, to: 300, gain: 0.1 }); },
    error() { tone({ from: 150, duration: 0.16, type: 'square', gain: 0.08 }); },
    aim() { tone({ from: 1200, to: 1500, duration: 0.05, gain: 0.08 }); },
    alert() { tone({ from: 660, duration: 0.1, gain: 0.15 }); tone({ from: 880, duration: 0.14, gain: 0.15, delay: 0.11 }); }
  };

  return {
    play(name, ...args) {
      if (!enabled || !effects[name]) return;
      try { effects[name](...args); } catch { /* audio is a nicety; never break the game */ }
    },
    setEnabled(on) { enabled = on; },
    setVolume(value) {
      volume = Math.min(1, Math.max(0, value));
      if (master) master.gain.value = volume;
    }
  };
})();
