// ─────────────────────────────────────────────────────────────
//  Setup
// ─────────────────────────────────────────────────────────────

const canvas   = document.getElementById('canvas');
const ctx      = canvas.getContext('2d');
const cursorEl = document.getElementById('cursor');
const hintEl   = document.getElementById('hint');

let W, H;

// TV screen bounds (derived from CSS variables)
let screenL, screenT, screenR, screenB; // left, top, right, bottom (px from viewport edge)

function readTvBounds() {
  const s = getComputedStyle(document.documentElement);
  const get = v => parseFloat(s.getPropertyValue(v));
  const mt   = get('--tv-mt');
  const ms   = get('--tv-ms');
  const mb   = get('--tv-mb');
  const bz   = get('--tv-bz');
  const bzb  = get('--tv-bz-b');
  screenT = mt  + bz;
  screenL = ms  + bz;
  screenR = W   - ms  - bz;
  screenB = H   - mb  - bzb;
}

function resize() {
  W = canvas.width  = window.innerWidth;
  H = canvas.height = window.innerHeight;
  readTvBounds();
}
resize();
window.addEventListener('resize', resize);

// ─────────────────────────────────────────────────────────────
//  Wave physics constants
// ─────────────────────────────────────────────────────────────

const SPEED      = 360;
const OMEGA      = 7.2;
const T_DECAY    = 0.16;
const LIFETIME   = 14;
const R_H_WALL   = 0.72;   // left / right wall amplitude
const R_V_WALL   = 0.90;   // top  / bottom wall amplitude (boosted)
const R_CORNER   = 0.50;
const DISP       = 30;
const LINE_N     = 68;
const STEP       = 4;
const MAX_CHARGE = 2.2;

// ─────────────────────────────────────────────────────────────
//  Source class
// ─────────────────────────────────────────────────────────────

class Source {
  constructor(x, y, t0, amp, omegaMult = 1.0, isReflected = false) {
    this.x = x;
    this.y = y;
    this.t0 = t0;
    this.amp = amp;
    this.omegaMult = omegaMult;
    this.isReflected = isReflected;
  }

  valueAt(px, py, t) {
    const elapsed = t - this.t0;
    if (elapsed <= 0) return 0;

    const dx = px - this.x;
    const dy = py - this.y;
    const r  = Math.sqrt(dx * dx + dy * dy);

    const front = elapsed * SPEED;
    if (r > front + 55) return 0;
    const frontFade = r > front - 55 ? Math.max(0, (front - r) / 55) : 1;

    const spatDecay = 1 / (1 + r * 0.0008);
    const tempDecay = Math.exp(-elapsed * T_DECAY);
    const om        = OMEGA * this.omegaMult;
    const phase     = (om / SPEED) * r - om * elapsed;

    return this.amp * Math.sin(phase) * spatDecay * tempDecay * frontFade;
  }
}

// ─────────────────────────────────────────────────────────────
//  Source pool
// ─────────────────────────────────────────────────────────────

let sources = [];

function addClick(cx, cy, t, amp = 1.0) {
  // Remap click coordinates to screen-local space for reflection math
  // Walls = screen edges
  const sw = screenR - screenL;  // screen width
  const sh = screenB - screenT;  // screen height

  // Translate so screen origin is (0,0)
  const lx = cx - screenL;
  const ly = cy - screenT;

  // Primary
  sources.push(new Source(cx, cy, t, amp, 1.0, false));

  // Wall reflections (image-source method, walls = screen edges)
  const aH = R_H_WALL * amp;
  const aV = R_V_WALL * amp;
  // Right wall mirror:  x → 2*sw - lx  → add screenL back
  sources.push(new Source(screenL + 2 * sw - lx, cy,       t, aH, 0.965, true));
  // Left wall mirror:   x → -lx
  sources.push(new Source(screenL - lx,           cy,       t, aH, 0.965, true));
  // Bottom wall mirror: y → 2*sh - ly
  sources.push(new Source(cx, screenT + 2 * sh - ly,        t, aV, 0.960, true));
  // Top wall mirror:    y → -ly
  sources.push(new Source(cx, screenT - ly,                  t, aV, 0.960, true));

  // Corner double-bounces
  const aC = R_CORNER * amp;
  sources.push(new Source(screenL + 2*sw - lx, screenT + 2*sh - ly, t, aC, 0.930, true));
  sources.push(new Source(screenL - lx,         screenT - ly,         t, aC, 0.930, true));
  sources.push(new Source(screenL + 2*sw - lx, screenT - ly,          t, aC, 0.930, true));
  sources.push(new Source(screenL - lx,         screenT + 2*sh - ly,  t, aC, 0.930, true));
}

// ─────────────────────────────────────────────────────────────
//  Ambient shimmer
// ─────────────────────────────────────────────────────────────

const AMBIENT = [
  { fx: 0.27, fy: 0.42, ph: 0.0, sp: 0.55, om: 1.8 },
  { fx: 0.72, fy: 0.58, ph: 2.4, sp: 0.48, om: 2.1 },
  { fx: 0.50, fy: 0.22, ph: 4.9, sp: 0.62, om: 1.6 },
  { fx: 0.18, fy: 0.75, ph: 1.7, sp: 0.50, om: 2.4 },
];

function ambientWave(px, py, t) {
  let v = 0;
  for (const a of AMBIENT) {
    // Positions relative to screen area
    const ax = screenL + a.fx * (screenR - screenL);
    const ay = screenT + a.fy * (screenB - screenT);
    const r  = Math.sqrt((px - ax) ** 2 + (py - ay) ** 2);
    const k  = a.om / (a.sp * SPEED);
    v += 0.055 * Math.sin(k * r - a.om * t + a.ph) / (1 + r * 0.002);
  }
  return v;
}

// ─────────────────────────────────────────────────────────────
//  Color helpers
// ─────────────────────────────────────────────────────────────

function lineColor(primaryE, reflectedE, totalE) {
  const ratio = reflectedE / (primaryE + reflectedE + 0.001);
  const r = Math.min(155 + totalE * 50 + ratio * 55, 255);
  const g = Math.min(165 + totalE * 45 - ratio * 10, 255);
  const b = Math.min(210 + totalE * 35 - ratio * 65, 255);
  return {
    r: Math.round(r),
    g: Math.round(g),
    b: Math.round(b),
    alpha: 0.20 + totalE * 0.46,
  };
}

// ─────────────────────────────────────────────────────────────
//  Mouse / touch state
// ─────────────────────────────────────────────────────────────

let mx = -9999, my = -9999;
let lastHoverT = 0, lastHx = -9999, lastHy = -9999;
let hoverSources = [];
let interacted = false;

let isCharging  = false;
let chargeStart = 0;
let chargePx = 0, chargePy = 0;

document.addEventListener('mousemove', e => {
  mx = e.clientX;
  my = e.clientY;
  cursorEl.style.left = mx + 'px';
  cursorEl.style.top  = my + 'px';
});

function inScreen(x, y) {
  return x >= screenL && x <= screenR && y >= screenT && y <= screenB;
}

canvas.addEventListener('mousedown', e => {
  if (e.button !== 0 || !inScreen(e.clientX, e.clientY)) return;
  isCharging  = true;
  chargeStart = performance.now();
  chargePx    = e.clientX;
  chargePy    = e.clientY;
  cursorEl.classList.add('charging');
});

canvas.addEventListener('mouseup', e => {
  if (!isCharging) return;
  const held     = (performance.now() - chargeStart) / 1000;
  const progress = Math.min(held / MAX_CHARGE, 1);
  const amp      = 0.6 + progress * 1.4;
  const t        = performance.now() / 1000;

  addClick(chargePx, chargePy, t, amp);
  isCharging = false;
  cursorEl.classList.remove('charging');

  if (!interacted) {
    interacted = true;
    hintEl.classList.add('fade');
  }
});

window.addEventListener('mouseup', () => {
  // Safety: cancel charge if released anywhere
  if (isCharging) {
    isCharging = false;
    cursorEl.classList.remove('charging');
  }
});

canvas.addEventListener('mouseleave', () => {
  if (isCharging) {
    isCharging = false;
    cursorEl.classList.remove('charging');
  }
});

// Touch
let touchCharging = false, touchChargeStart = 0, touchChargePx = 0, touchChargePy = 0;
let lastTouchHoverT = 0, lastTouchHx = -9999, lastTouchHy = -9999;

// Swap hint text on touch devices
if (window.matchMedia('(hover: none)').matches) {
  hintEl.innerHTML = 'Hold &amp; release to send<br><span>Longer hold → stronger wave</span>';
}

canvas.addEventListener('touchstart', e => {
  e.preventDefault();
  const touch = e.changedTouches[0];
  if (!inScreen(touch.clientX, touch.clientY)) return;
  touchCharging    = true;
  touchChargeStart = performance.now();
  touchChargePx    = touch.clientX;
  touchChargePy    = touch.clientY;
  // Mirror charge position so draw loop can render ring
  chargePx = touch.clientX;
  chargePy = touch.clientY;
  chargeStart = touchChargeStart;
  isCharging = true;
}, { passive: false });

canvas.addEventListener('touchmove', e => {
  e.preventDefault();
  const touch = e.changedTouches[0];
  mx = touch.clientX;
  my = touch.clientY;
  // Hover shimmer while dragging (not while charging)
  if (!touchCharging && inScreen(mx, my)) {
    const t = performance.now() / 1000;
    if ((Math.abs(mx - lastTouchHx) > 4 || Math.abs(my - lastTouchHy) > 4) &&
        t - lastTouchHoverT > 0.18) {
      hoverSources.push(new Source(mx, my, t, 0.055, 1.0, false));
      lastTouchHx = mx; lastTouchHy = my;
      lastTouchHoverT = t;
    }
  }
}, { passive: false });

canvas.addEventListener('touchend', e => {
  e.preventDefault();
  if (!touchCharging) return;
  const held     = (performance.now() - touchChargeStart) / 1000;
  const progress = Math.min(held / MAX_CHARGE, 1);
  const amp      = 0.6 + progress * 1.4;
  addClick(touchChargePx, touchChargePy, performance.now() / 1000, amp);
  touchCharging = false;
  isCharging = false;

  if (!interacted) {
    interacted = true;
    hintEl.classList.add('fade');
  }
}, { passive: false });

canvas.addEventListener('touchcancel', e => {
  touchCharging = false;
  isCharging = false;
}, { passive: false });

// ─────────────────────────────────────────────────────────────
//  Render loop
// ─────────────────────────────────────────────────────────────

function draw(ms) {
  const t = ms / 1000;

  // Hover shimmer (screen area only)
  if (!isCharging && inScreen(mx, my) &&
      (Math.abs(mx - lastHx) > 2 || Math.abs(my - lastHy) > 2)) {
    if (t - lastHoverT > 0.18) {
      hoverSources.push(new Source(mx, my, t, 0.055, 1.0, false));
      lastHx = mx; lastHy = my;
      lastHoverT = t;
    }
  }
  if (hoverSources.length > 0) {
    hoverSources = hoverSources.filter(s => (t - s.t0) < 2.5);
  }

  // Prune & cap
  sources = sources.filter(s => s.t0 > t - LIFETIME);
  if (sources.length > 72) sources = sources.slice(-72);

  // ── Full canvas background ─────────────────────────────────
  ctx.fillStyle = '#07070e';
  ctx.fillRect(0, 0, W, H);

  // ── Clip to TV screen ──────────────────────────────────────
  ctx.save();
  ctx.beginPath();
  ctx.rect(screenL, screenT, screenR - screenL, screenB - screenT);
  ctx.clip();

  // ── Horizontal scan lines ──────────────────────────────────
  const screenH = screenB - screenT;
  const spacing = screenH / (LINE_N + 1);

  for (let li = 1; li <= LINE_N; li++) {
    const baseY = screenT + li * spacing;
    const xs = [], ys = [];
    let maxTotal = 0, maxPrimary = 0, maxReflected = 0;

    for (let x = screenL; x <= screenR; x += STEP) {
      let wP = 0, wR = 0;

      for (let i = 0; i < sources.length; i++) {
        const v = sources[i].valueAt(x, baseY, t);
        if (sources[i].isReflected) wR += v;
        else                        wP += v;
      }
      for (let i = 0; i < hoverSources.length; i++) {
        wP += hoverSources[i].valueAt(x, baseY, t);
      }

      const w = ambientWave(x, baseY, t) + wP + wR;

      const aT = Math.abs(w), aP = Math.abs(wP), aR = Math.abs(wR);
      if (aT > maxTotal)     maxTotal     = aT;
      if (aP > maxPrimary)   maxPrimary   = aP;
      if (aR > maxReflected) maxReflected = aR;

      xs.push(x);
      ys.push(baseY + w * DISP);
    }

    const pE  = Math.min(maxPrimary, 1);
    const rE  = Math.min(maxReflected, 1);
    const tE  = Math.min(maxTotal, 1);
    const col = lineColor(pE, rE, tE);

    ctx.beginPath();
    ctx.moveTo(xs[0], ys[0]);
    for (let i = 1; i < xs.length; i++) ctx.lineTo(xs[i], ys[i]);
    ctx.strokeStyle = `rgba(${col.r},${col.g},${col.b},${col.alpha.toFixed(3)})`;
    ctx.lineWidth   = 0.55 + tE * 0.55;
    ctx.stroke();
  }

  ctx.restore();

  // ── Charge ring (drawn over clip, so it sits on screen surface) ──
  if (isCharging) {
    const held     = (performance.now() - chargeStart) / 1000;
    const progress = Math.min(held / MAX_CHARGE, 1);

    const ringR = 5 + progress * 40;
    const ringA = 0.12 + progress * 0.55;

    ctx.beginPath();
    ctx.arc(chargePx, chargePy, ringR, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(255,255,255,${ringA.toFixed(3)})`;
    ctx.lineWidth   = 0.8 + progress * 0.6;
    ctx.stroke();

    if (progress > 0.2) {
      ctx.beginPath();
      ctx.arc(chargePx, chargePy, ringR * 1.55, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(255,255,255,${((progress - 0.2) * 0.22).toFixed(3)})`;
      ctx.lineWidth   = 0.5;
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(chargePx, chargePy, 2.5, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(255,255,255,${(0.5 + progress * 0.45).toFixed(3)})`;
    ctx.fill();
  }

  requestAnimationFrame(draw);
}

requestAnimationFrame(draw);
