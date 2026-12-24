// Game rules only, no drawing. y points up; 10 units = 1 metre on screen.
const DT = 1 / 120;
const W = 400;
const PLAYER_R = 6;
const GRAVITY = 260;
// [at the start, high up]: gentle first stars, full pull later
const SHRINK = [12, 34];      // how fast a held orbit tightens, units/s
const SPIN_UP = [110, 230];   // how fast a held orbit accelerates, units/s²
const CATCH_ROOM = [55, 40];  // least distance from the core a catch starts at, units
const STEER = 10;             // how quickly a catch bends into orbit, 1/s: lower is smoother but looser
const MAX_SPEED = 680;
const HOLE_REACH = 150;
const TURN = Math.PI * 2;

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const difficulty = y => Math.max(0, y) / (Math.max(0, y) + 6000);   // 0 at the start, creeping towards 1

// mulberry32. The seed lives in the game state so a run can be copied and replayed.
function rand(g) {
  let t = (g.seed = (g.seed + 0x6D2B79F5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

const starX = (g, s) => s.x + s.sway * Math.sin(g.time * s.rate + s.phase);

function addStar(g) {
  const prev = g.stars[g.stars.length - 1];
  const d = difficulty(prev.y);
  const extra = prev.type === 'burnout' ? 0 : rand(g) * 85;   // one turn builds little speed, so no wide gap next
  const y = prev.y + lerp(150, 235, d) + extra;
  const roll = rand(g);
  const type = y > 3500 && roll < 0.25 ? 'burnout' : y > 1500 && roll < 0.6 ? 'drift' : 'plain';
  const sway = type === 'drift' ? lerp(20, 50, d) : 0;
  const x = lerp(100 + sway, 300 - sway, rand(g));
  g.stars.push({
    id: prev.id + 1, x, y, type, sway, gone: false,
    rate: 1 + rand(g), phase: rand(g) * TURN,
    halo: lerp(112, 74, d), core: lerp(17, 11, d),
  });
  if (y > 6000 && prev.type !== 'burnout' && rand(g) < 0.3) {   // a burnout star gives one launch, so keep its way clear
    const mid = (x + prev.x) / 2;
    g.holes.push({ x: mid < W / 2 ? W - 45 : 45, y: (y + prev.y) / 2, r: 13 });
  }
}

function newGame(seed) {
  const first = { id: 0, x: W / 2, y: 0, type: 'plain', sway: 0, gone: false, rate: 0, phase: 0, halo: 112, core: 17 };
  const g = {
    seed, time: 0, state: 'ready', cause: null, held: false,
    x: W / 2 + 90, y: 0, vx: 0, vy: 300,
    stars: [first], holes: [], dark: -450,
    orbit: { star: first, sx: W / 2, r: 90, target: 90, dir: 1, speed: 300, turned: 0 },
    last: null, quick: false, top: 0, maxY: 0, combo: 0, bonus: 0,
  };
  extendMap(g);
  return g;
}

function extendMap(g) {
  while (g.stars[g.stars.length - 1].y < g.y + 1500) addStar(g);
  g.stars = g.stars.filter(s => s.y > g.dark - 200 || s === g.orbit?.star);
  g.holes = g.holes.filter(h => h.y > g.dark - 200);
}

function press(g) {
  g.held = true;
  if (g.state === 'ready') g.state = 'play';
}

function release(g) {
  g.held = false;
  if (g.state === 'play' && g.orbit) letGo(g);
}

function letGo(g) {
  g.last = g.orbit.star;
  g.quick = g.orbit.turned < TURN;
  g.orbit = null;
}

function latch(g) {
  let best = null, bestDist = Infinity;
  for (const s of g.stars) {
    const dist = Math.hypot(g.x - starX(g, s), g.y - s.y);
    if (s === g.last && dist > s.halo) g.last = null;   // may be caught again once you have left it
    if (!s.gone && s !== g.last && dist <= s.halo && dist < bestDist) [best, bestDist] = [s, dist];
  }
  if (!best || !g.held) return;
  const sx = starX(g, best), dx = g.x - sx, dy = g.y - best.y;
  const drift = (dx * g.vx + dy * g.vy) / Math.max(bestDist, 1);   // speed towards (-) or away from (+) the star
  const room = best.core + lerp(...CATCH_ROOM, difficulty(best.y));   // a dead-centre catch still leaves time to react
  g.orbit = {
    star: best, sx, r: bestDist,
    target: clamp(bestDist + drift / STEER / 2, room, best.halo),   // settle where momentum is already heading
    dir: dx * g.vy - dy * g.vx >= 0 ? 1 : -1,
    speed: clamp(Math.hypot(g.vx, g.vy), 300, 420), turned: 0,
  };
  if (best.id > g.top) {
    g.top = best.id;
    g.combo = g.quick ? g.combo + 1 : 0;
    g.bonus += g.combo * 2;
  }
}

function die(g, cause) {
  g.state = 'dead';
  g.cause = cause;
}

function stepOrbit(g) {
  const o = g.orbit, s = o.star;
  if (g.state === 'play') {
    const d = difficulty(s.y);
    o.target -= lerp(...SHRINK, d) * DT;
    o.speed = Math.min(MAX_SPEED, o.speed + lerp(...SPIN_UP, d) * DT);
  }
  // Bend the current velocity towards the orbit instead of snapping to it, so catches look like one swing.
  const sx = starX(g, s);
  g.x += sx - o.sx;
  o.sx = sx;
  const dx = g.x - sx, dy = g.y - s.y, r = Math.max(Math.hypot(dx, dy), 1);
  const turn = o.speed / Math.max(r, o.target) * DT;
  const c = Math.cos(turn), n = Math.sin(turn) * o.dir;
  const vx = g.vx * c - g.vy * n, vy = g.vx * n + g.vy * c;
  const out = clamp((o.target - r) * 8, -0.7 * o.speed, 0.7 * o.speed);
  const steer = STEER * DT;
  g.vx = vx + ((dx * out - dy * o.dir * o.speed) / r - vx) * steer;
  g.vy = vy + ((dy * out + dx * o.dir * o.speed) / r - vy) * steer;
  g.x += g.vx * DT;
  g.y += g.vy * DT;
  o.r = Math.hypot(g.x - sx, g.y - s.y);
  if (g.state === 'play') o.turned += turn;
  if (o.target <= s.core + PLAYER_R) die(g, 'burn');
  else if (s.type === 'burnout' && o.turned >= TURN) {
    s.gone = true;
    letGo(g);
  }
}

function stepFlight(g) {
  g.vy -= GRAVITY * DT;
  for (const h of g.holes) {
    const dx = h.x - g.x, dy = h.y - g.y, dist = Math.hypot(dx, dy);
    if (dist < h.r + PLAYER_R) return die(g, 'hole');
    if (dist < HOLE_REACH) {
      const pull = 900 * (1 - dist / HOLE_REACH) * DT / dist;
      g.vx += dx * pull;
      g.vy += dy * pull;
    }
  }
  g.x += g.vx * DT;
  g.y += g.vy * DT;
  if (g.x < PLAYER_R) g.vx = Math.abs(g.vx);
  if (g.x > W - PLAYER_R) g.vx = -Math.abs(g.vx);
  latch(g);
}

function step(g) {
  if (g.state === 'dead') return;
  g.time += DT;
  if (g.orbit) stepOrbit(g);
  else stepFlight(g);
  if (g.state !== 'play') return;
  g.maxY = Math.max(g.maxY, g.y);
  g.dark = Math.max(g.dark + lerp(30, 115, difficulty(g.maxY)) * DT, g.maxY - 700);
  if (g.y < g.dark) die(g, 'dark');
  extendMap(g);
}

const height = g => Math.floor(g.maxY / 10);
const score = g => height(g) + g.bonus;

if (typeof module !== 'undefined') module.exports = { DT, newGame, press, release, step, score, starX };
