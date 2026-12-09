'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const P = require('../shared/physics');
const DZ = require('../shared/designs');
const R = require('../shared/rules');
const { validateOrders } = require('../shared/orders');
const { generateMap } = require('../shared/gen');
const clone = (o) => JSON.parse(JSON.stringify(o));

test('starting designs pass the validator and reproduce the old roster roughly', () => {
  for (const [id, spec] of Object.entries(DZ.BASE_SPECS)) assert.ok(P.evaluate(spec).ok, id);
  assert.equal(DZ.BASE.armor.hp, 14); assert.equal(DZ.BASE.armor.atk, 7); assert.equal(DZ.BASE.armor.cost, 6);
  assert.ok(DZ.BASE.drone.kmPerDay > DZ.BASE.armor.kmPerDay && DZ.BASE.armor.kmPerDay > DZ.BASE.inf.kmPerDay - 1);
});

test('FTL design is rejected', () => {
  const d = clone(DZ.BASE_SPECS.drone); d.claims = { speedKmh: 2e9 };
  const r = P.evaluate(d); assert.equal(r.ok, false); assert.match(r.reasons.join(), /faster than light/);
  const d2 = clone(DZ.BASE_SPECS.drone); d2.claims = { speedKmh: 5000 }; // subluminal but more than power and drag allow
  assert.match(P.evaluate(d2).reasons.join(), /power and drag allow only/);
});

test('free-energy designs are rejected', () => {
  const a = clone(DZ.BASE_SPECS.armor); a.power = { source: 'perpetual_motion', kw: 5000, storageJ: 0 };
  assert.match(P.evaluate(a).reasons.join(), /not physical|free energy/);
  const b = clone(DZ.BASE_SPECS.armor); b.power = { source: 'diesel', kw: 1100, storageJ: 0 };
  assert.match(P.evaluate(b).reasons.join(), /no stored energy/);
  const c = clone(DZ.BASE_SPECS.armor); c.power.efficiency = 1.4;
  assert.match(P.evaluate(c).reasons.join(), /conservation of energy/);
  const d = clone(DZ.BASE_SPECS.armor); d.massKg = 1000; // claims to be lighter than its own parts
  assert.match(P.evaluate(d).reasons.join(), /conservation of mass/);
  const e = { name: 'laser', domain: 'land', mobility: 'tracked', power: { source: 'battery', kw: 500, storageJ: 1e8 }, weapon: { kind: 'directed', energyPerShotJ: 1e8, shotsPerTurn: 50 }, count: 1 };
  assert.match(P.evaluate(e).reasons.join(), /conservation of energy|thermal/);
});

test('heavier armour makes the same vehicle slower (power-to-weight, rolling resistance)', () => {
  const light = clone(DZ.BASE_SPECS.armor), heavy = clone(DZ.BASE_SPECS.armor);
  heavy.armor.thicknessMm = 1200; light.count = heavy.count = 10;
  const a = P.evaluate(light), b = P.evaluate(heavy);
  assert.ok(a.ok && b.ok);
  assert.ok(b.massKg > a.massKg * 1.3, 'heavier');
  assert.ok(b.speedMs < a.speedMs, `slower: ${b.speedMs} < ${a.speedMs}`);
  assert.ok(b.protMm > a.protMm, 'better protected');
  assert.ok(DZ.stats(heavy).kmPerDay < DZ.stats(light).kmPerDay);
});

test('square-cube and other physics limits', () => {
  const ship = { name: 'frigate', domain: 'sea', power: { source: 'diesel', kw: 30000, storageJ: 4e12 }, armor: { material: 'steel', thicknessMm: 20 }, weapon: { kind: 'explosive', energyPerShotJ: 4e8, shotsPerTurn: 8, rangeKm: 150 }, sensors: { kw: 200 }, crew: 120, count: 2 };
  const s = P.evaluate(ship); assert.ok(s.ok, s.reasons.join());
  const fast = clone(ship); fast.power.kw = 2e6; // more power: hull speed caps it
  assert.ok(P.evaluate(fast).speedMs < 25, 'displacement hull speed limit');
  const gun = clone(DZ.BASE_SPECS.armor); gun.weapon = { kind: 'kinetic', energyPerShotJ: 5e9, shotsPerTurn: 1, rangeKm: 4, projectileKg: 10 };
  assert.match(P.evaluate(gun).reasons.join(), /muzzle velocity/);
  const far = clone(DZ.BASE_SPECS.armor); far.weapon.rangeKm = 4000;
  assert.match(P.evaluate(far).reasons.join(), /ballistic limit/);
  const plane = clone(DZ.BASE_SPECS.drone); plane.power.kw = 2;
  assert.match(P.evaluate(plane).reasons.join(), /too low to fly/);
});

test('orbital mechanics: rocket equation and Isp energy limit', () => {
  const sat = { name: 'Recon sat', domain: 'space', power: { source: 'chemical_rocket', kw: 0 }, orbit: { altitudeKm: 500, isp: 440, propellantFrac: 0.94, thrustToWeight: 1.4 }, sensors: { kw: 2 }, count: 1 };
  const ok = P.evaluate(sat); assert.ok(ok.ok, ok.reasons.join());
  const weak = clone(sat); weak.orbit.propellantFrac = 0.7;
  assert.match(P.evaluate(weak).reasons.join(), /delta-v/);
  const magic = clone(sat); magic.orbit.isp = 2000;
  assert.match(P.evaluate(magic).reasons.join(), /Isp/);
});

test('cyber designs are bounded by compute, bandwidth and power', () => {
  const c = { name: 'cell', domain: 'cyber', power: { source: 'grid', kw: 400 }, cyber: { computeKw: 350, bandwidthGbps: 8 }, crew: 10, count: 1 };
  assert.ok(DZ.stats(c).bots >= 1 && DZ.stats(c).bots <= 3);
  const big = clone(c); big.cyber.computeKw = 3000; big.power.kw = 3000; big.cyber.bandwidthGbps = 2;
  assert.equal(DZ.stats(big).bots, 1, 'bandwidth-bound');
  const nopower = clone(c); nopower.power.kw = 10;
  assert.match(P.evaluate(nopower).reasons.join(), /compute draws/);
});

test('a valid novel design is accepted, researched and fielded with physics-derived stats', () => {
  const map = generateMap({ size: 40, seed: 1 }); const st = R.newGame(map, { seed: 1 });
  const novel = { name: 'Hover ATGM carrier', domain: 'land', mobility: 'wheeled', power: { source: 'battery', kw: 300, storageJ: 6e9 },
    armor: { material: 'ceramic', thicknessMm: 40, coverage: 0.35 }, weapon: { kind: 'explosive', energyPerShotJ: 3e6, shotsPerTurn: 6, rangeKm: 8 }, sensors: { kw: 0.5 }, crew: 2, autonomy: 0.5, count: 40 };
  const v = DZ.check(novel); assert.ok(v.ok, v.reasons.join());
  const o = validateOrders({ research: [{ spec: novel }] }, st, map, 'red'); assert.equal(o.orders.research.length, 1, o.errors.join());
  st.sides.red.credits = 100;
  R.resolveTurn(st, map, { red: o.orders });
  assert.equal(st.rd.red.length, 1); const turns = v.stats.rdTurns;
  for (let i = 1; i < turns; i++) R.resolveTurn(st, map, {});
  const id = Object.keys(st.lib.red).find((k) => st.lib.red[k].name === 'Hover ATGM carrier'); assert.ok(id, 'design entered the library');
  assert.equal(st.lib.blue[id], undefined, 'only red owns it');
  const dc = st.dcs.findIndex((d) => d.owner === 1);
  st.sides.red.credits = 100; R.resolveTurn(st, map, { red: { builds: [{ design: id, dc }] } });
  const u = st.units.find((x) => x.d === id); assert.ok(u, 'fielded');
  assert.equal(R.spec(st, u).kmPerDay, v.stats.kmPerDay);
  // blue cannot build red's design (identical rules, separate libraries)
  const ob = validateOrders({ builds: [{ design: id, dc: st.dcs.findIndex((d) => d.owner === 2) }] }, st, map, 'blue');
  assert.equal(ob.orders.builds.length, 0);
  // invalid research is rejected with the physics reason
  const bad = validateOrders({ research: [{ spec: { ...novel, claims: { speedKmh: 1e10 } } }] }, st, map, 'red');
  assert.match(bad.errors.join(), /faster than light/);
});

test('design stats are cached (fast turns)', () => {
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < 20000; i++) DZ.stats(DZ.BASE_SPECS.armor);
  assert.ok(Number(process.hrtime.bigint() - t0) / 1e6 < 500);
});

test('heuristic design search only proposes valid, better designs', () => {
  const lib = DZ.baseLibrary();
  const best = DZ.search(lib, { seed: 7, turn: 9, tries: 30 });
  if (best) { assert.ok(DZ.check(best.spec).ok); assert.ok(best.v > DZ.value(lib[best.parent].s)); }
});
