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
  for (let seed = 1; seed <= 30; seed++) {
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
