const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('./sim.js');

const run = (g, seconds) => { for (let i = 0; i < seconds / S.DT && g.state !== 'dead'; i++) S.step(g); };
const launched = seed => { const g = S.newGame(seed); S.press(g); run(g, 0.3); S.release(g); return g; };

test('same seed gives the same map, another seed a different one', () => {
  const xs = seed => S.newGame(seed).stars.map(s => s.x);
  assert.deepEqual(xs(1), xs(1));
  assert.notDeepEqual(xs(1), xs(2));
});

test('waiting on the start screen is safe', () => {
  const g = S.newGame(1);
  run(g, 30);
  assert.equal(g.state, 'ready');
});

test('holding tightens and speeds up the orbit, then burns', () => {
  const g = S.newGame(1);
  S.press(g);
  run(g, 0.1);
  const { r, speed } = g.orbit;
  run(g, 0.5);
  assert.ok(g.orbit.r < r && g.orbit.speed > speed);
  run(g, 5);
  assert.equal(g.cause, 'burn');
});

test('even a dead-centre catch leaves time to react, most of all early on', () => {
  const secondsToBurn = y => {
    const g = S.newGame(1), star = g.stars[1];
    Object.assign(star, { y, type: 'plain', sway: 0 });
    Object.assign(g, { state: 'play', orbit: null, x: star.x + 5, y, vx: 0, vy: 100 });
    S.press(g);
    const from = g.time;
    run(g, 10);
    assert.equal(g.cause, 'burn');
    return g.time - from;
  };
  const [start, at200m, high] = [150, 2000, 30000].map(secondsToBurn);
  console.log(`seconds to burn from a dead-centre catch: ${start.toFixed(1)} at the start, ${at200m.toFixed(1)} at 200 m, ${high.toFixed(1)} at 3000 m`);
  assert.ok(start > 3 && at200m > 2 && high < 1.5);
});

test('catching a star never jerks, however close, and settles into orbit', () => {
  let worst = 0;
  for (let offset = -100; offset <= 100; offset += 10) {
    for (const vy of [150, 420, -300]) {
      const g = S.newGame(1), star = g.stars[1];
      Object.assign(g, { state: 'play', orbit: null, x: star.x + offset, y: star.y - 30, vx: 60, vy });
      S.press(g);
      for (let i = 0; i < 96; i++) {
        const { vx, vy } = g;
        S.step(g);
        worst = Math.max(worst, Math.hypot(g.vx - vx, g.vy - vy));
      }
      assert.ok(Math.abs(g.orbit.r - g.orbit.target) < 6, `offset ${offset}, vy ${vy}: ${g.orbit.r} vs ${g.orbit.target}`);
    }
  }
  console.log(`biggest velocity change in one tick: ${worst.toFixed(0)}`);
  assert.ok(worst < 80);
});

test('never holding again ends in darkness', () => {
  const g = launched(1);
  run(g, 60);
  assert.equal(g.cause, 'dark');
});

test('a burnout star lets go after one turn and is gone', () => {
  const g = S.newGame(1);
  const star = g.stars[0];
  star.type = 'burnout';
  S.press(g);
  for (let i = 0; i < 600 && g.orbit; i++) S.step(g);
  assert.equal(g.orbit, null);
  assert.equal(g.state, 'play');
  assert.equal(star.gone, true);
});

test('quick launches build the combo, slow ones reset it', () => {
  const catchNext = turned => {
    const g = S.newGame(1);
    S.press(g);
    S.step(g);
    g.orbit.turned = turned;
    S.release(g);
    const next = g.stars[1];
    Object.assign(g, { x: S.starX(g, next) + 50, y: next.y, vx: 0, vy: 100, combo: 3 });
    S.press(g);
    S.step(g);
    assert.equal(g.orbit.star, next);
    return g;
  };
  const quick = catchNext(1);
  assert.equal(quick.combo, 4);
  assert.ok(quick.bonus > 0);
  const slow = catchNext(7);
  assert.equal(slow.combo, 0);
  assert.equal(slow.bonus, 0);
});

// Plays by trying each release moment on a copy of the game and taking the middle of those that work.
function botRun(seed, goal) {
  const g = S.newGame(seed);
  S.press(g);
  const windows = [];
  while (g.top < goal) {
    const from = g.top, good = [];
    const probe = structuredClone(g);
    for (let t = 0; probe.orbit && probe.state === 'play'; t += 3) {
      const c = structuredClone(probe);
      S.release(c);
      S.press(c);
      for (let i = 0; i < 360 && c.state === 'play' && c.top === from; i++) S.step(c);
      if (c.top > from && c.state === 'play') good.push(t);
      for (let i = 0; i < 3; i++) S.step(probe);
    }
    if (!good.length) return { g, windows };
    windows.push(good.length * 3 * S.DT * 1000);
    const wait = good[good.length >> 1];
    for (let i = 0; i < wait; i++) S.step(g);
    S.release(g);
    S.press(g);
    for (let i = 0; i < 360 && g.state === 'play' && g.top === from; i++) S.step(g);
    if (g.top === from || g.state !== 'play') return { g, windows };
  }
  return { g, windows };
}

test('every map is beatable: a bot clears 100 stars on 30 seeds', () => {
  const early = [], late = [], types = new Set();
  // SEEDS=1-10 runs a slice, so slices can run side by side
  const [from, to] = (process.env.SEEDS || '1-30').split('-').map(Number);
  for (let seed = from; seed <= to; seed++) {
    const { g, windows } = botRun(seed, 100);
    assert.ok(g.top >= 100, `seed ${seed} stuck at star ${g.top}, height ${Math.round(g.maxY)}, ${g.state} ${g.cause}`);
    early.push(...windows.slice(0, 10));
    late.push(...windows.slice(-10));
    g.stars.forEach(s => types.add(s.type));
  }
  const mean = a => a.reduce((x, y) => x + y) / a.length;
  console.log(`time per star in which letting go works: early ${mean(early).toFixed(0)}ms, late ${mean(late).toFixed(0)}ms, worst ${Math.min(...late).toFixed(0)}ms`);
  assert.ok(mean(late) < mean(early), 'should get harder');
  assert.ok(types.has('drift') && types.has('burnout'));
});
