// Tiny synth sound effects made with WebAudio - no sound files needed.
let ctx = null, master = null, noiseBuf = null, volume = 0.6;

export function initAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain(); master.gain.value = volume; master.connect(ctx.destination);
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
}
export function setVolume(v) { volume = v; if (master) master.gain.value = v; }

function tone(type, f0, f1, dur, vol, delay = 0) {
  if (!ctx || vol <= 0.001) return;
  const t = ctx.currentTime + delay, o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.02);
}
function noise(dur, vol, f0, f1, delay = 0) {
  if (!ctx || vol <= 0.001) return;
  const t = ctx.currentTime + delay, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = noiseBuf; s.loop = true;
  f.type = 'lowpass'; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  s.connect(f); f.connect(g); g.connect(master); s.start(t); s.stop(t + dur + 0.02);
}

// every effect takes a loudness 0..1 (used to make far-away sounds quieter)
export const sfx = {
  pistol(v = 1) { tone('square', 880, 180, 0.09, 0.22 * v); noise(0.06, 0.25 * v, 4000, 800); },
  burst(v = 1) { tone('square', 1250, 320, 0.05, 0.2 * v); noise(0.05, 0.3 * v, 5500, 1200); },
  shotgun(v = 1) { noise(0.28, 0.7 * v, 2600, 250); tone('sawtooth', 160, 50, 0.18, 0.3 * v); },
  rocket(v = 1) { noise(0.45, 0.35 * v, 500, 2400); tone('sawtooth', 220, 70, 0.3, 0.2 * v); },
  grenade(v = 1) { tone('sine', 320, 90, 0.16, 0.5 * v); noise(0.05, 0.2 * v, 1200, 400); },
  boom(v = 1) { noise(0.8, 0.95 * v, 1400, 50); tone('sine', 95, 28, 0.55, 0.7 * v); },
  grapple() { tone('triangle', 280, 1300, 0.13, 0.3); noise(0.1, 0.12, 6000, 2000); },
  nope() { tone('square', 180, 120, 0.1, 0.12); },
  portal(v = 1) { tone('sine', 90, 420, 0.9, 0.22 * v); noise(0.9, 0.12 * v, 300, 2200); },
  crit(v = 1) { tone('triangle', 1320, 1980, 0.09, 0.28 * v); tone('triangle', 1980, 2640, 0.12, 0.2 * v, 0.07); },
  zap(v = 1) { noise(0.12, 0.35 * v, 7000, 2500); tone('sawtooth', 1800, 300, 0.1, 0.14 * v); },
  firework(v = 1) { tone('sine', 300, 1500, 0.16, 0.2 * v); noise(0.5, 0.6 * v, 3500, 300, 0.14); tone('square', 1400, 500, 0.3, 0.1 * v, 0.16); },
  abil(v = 1) { tone('triangle', 440, 1320, 0.18, 0.3 * v); tone('sine', 660, 1760, 0.22, 0.18 * v, 0.05); },
  fuse(v = 1) { tone('square', 900, 2200, 0.65, 0.16 * v); noise(0.65, 0.12 * v, 6000, 3000); },
  spit(v = 1) { tone('sine', 520, 160, 0.14, 0.3 * v); noise(0.08, 0.15 * v, 1500, 500); },
  wallJump() { tone('sine', 420, 760, 0.1, 0.16); noise(0.07, 0.2, 2500, 600); },
  slide() { noise(0.5, 0.3, 1800, 300); tone('sawtooth', 110, 70, 0.3, 0.06); },
  jump() { tone('sine', 300, 520, 0.09, 0.1); },
  pickup() { tone('square', 660, 660, 0.07, 0.16); tone('square', 990, 990, 0.11, 0.16, 0.07); },
  boost() { [523, 659, 784, 1047].forEach((f, i) => tone('triangle', f, f, 0.1, 0.22, i * 0.06)); },
  hit() { tone('square', 1500, 1300, 0.045, 0.16); },
  hurt() { tone('sawtooth', 240, 110, 0.16, 0.28); },
  bonk(v = 1) { tone('sine', 520, 110, 0.28, 0.5 * v); tone('square', 260, 60, 0.2, 0.15 * v); },
  slot(v = 1) { for (let i = 0; i < 9; i++) tone('square', 700 + (i % 3) * 250, 700 + (i % 3) * 250, 0.03, 0.1 * v, i * 0.09); }, // a gamble machine's reels spinning
  tick() { tone('square', 1100, 1100, 0.025, 0.08); },
  beep() { tone('square', 660, 660, 0.12, 0.2); },
  go() { tone('square', 990, 990, 0.3, 0.25); tone('square', 1320, 1320, 0.3, 0.2, 0.05); },
  win() { [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone('square', f, f, 0.14, 0.2, i * 0.11)); },
  land(v = 1) { tone('sine', 150, 55, 0.12, 0.28 * v); noise(0.07, 0.12 * v, 500, 120); },
  stomp(v = 1) { tone('sine', 75, 28, 0.4, 0.75 * v); noise(0.3, 0.5 * v, 320, 60); },
  crumble(v = 1) { noise(0.5, 0.5 * v, 900, 120); tone('square', 140, 50, 0.25, 0.18 * v); },
  charge(v = 1) { tone('sawtooth', 180, 1400, 1.1, 0.16 * v); },
  laser(v = 1) { tone('sawtooth', 1500, 500, 1.2, 0.2 * v); tone('square', 90, 70, 1.2, 0.14 * v); noise(1.2, 0.18 * v, 5000, 1500); },
  roar() { tone('sawtooth', 130, 45, 1.3, 0.5); tone('square', 95, 38, 1.3, 0.3); noise(1.1, 0.45, 700, 150); },
  saved() { [784, 988, 1175, 1568].forEach((f, i) => tone('triangle', f, f, 0.16, 0.25, i * 0.09)); },
};
