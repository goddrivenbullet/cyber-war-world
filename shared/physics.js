'use strict';
// Physics-bounded engineering: a design is a parametric spec; evaluate() checks it against
// conservation of energy and mass, no FTL, power-to-weight speed limits, drag/rolling losses,
// ballistic and kinetic energy limits, square-cube scaling, thermal limits for directed energy
// and the rocket equation, then derives cost, R&D time and fielded game stats from the physics.
// Pure simulation data. See docs-dev/PHYSICS.md for every formula and constant.
const C_LIGHT = 299792458, G = 9.80665, RHO_AIR = 1.225, MACH1 = 343, R_EARTH = 6371e3, LEO_DV = 9400;

const DOMAINS = ['land', 'sea', 'air', 'space', 'cyber', 'structure'];
// energy sources: E = usable specific energy of stored energy incl. tankage (J/kg), P = powerplant
// specific power (W/kg), eta = max stored-to-shaft efficiency, $kW = cost per kW (M$), $MJ = storage cost per MJ (M$)
const SOURCES = {
  diesel:  { E: 38e6, P: 400, eta: 0.40, kw: 0.00025, mj: 0.000002, storage: true },
  turbine: { E: 38e6, P: 1500, eta: 0.30, kw: 0.0006, mj: 0.000002, storage: true },
  jet:     { E: 38e6, P: 5000, eta: 0.32, kw: 0.0008, mj: 0.000002, storage: true },
  battery: { E: 0.8e6, P: 4000, eta: 0.90, kw: 0.0003, mj: 0.00004, storage: true },
  nuclear: { E: 3.9e12, P: 60, eta: 0.33, kw: 0.004, mj: 0, storage: true },   // fuel is effectively unlimited per match; reactor+shielding is heavy
  solar:   { E: 0, P: 80, eta: 1, kw: 0.002, mj: 0, storage: false, harvest: true }, // P: W/kg of array (ground avg; x2 in space)
  grid:    { E: 0, P: 2000, eta: 0.95, kw: 0.0002, mj: 0, storage: false, fixed: true }, // structures/cyber only: wired to a datacenter
  chemical_rocket: { E: 13.4e6, P: 50000, eta: 0.75, kw: 0.00002, mj: 0.000003, storage: true, rocket: true },
  nuclear_thermal: { E: 3.9e12, P: 3000, eta: 0.5, kw: 0.0003, mj: 0, storage: true, rocket: true, ispMax: 950 },
};
// armor materials: rho (kg/m3), eff = RHA-equivalent mass efficiency (protection per kg vs rolled steel), $ per kg (M$/kg)
const MATERIALS = {
  none: { rho: 0, eff: 0, cost: 0 }, steel: { rho: 7850, eff: 1.0, cost: 3e-6 }, aluminum: { rho: 2700, eff: 1.1, cost: 8e-6 },
  titanium: { rho: 4500, eff: 1.3, cost: 6e-5 }, ceramic: { rho: 3900, eff: 2.2, cost: 4e-5 }, composite: { rho: 1800, eff: 2.0, cost: 5e-5 },
};
// structure: mass fraction of the whole, bulk density (kg/m3) for square-cube sizing, structural cost M$/kg
const STRUCT = { land: { frac: 0.30, rho: 700, cost: 1.2e-5 }, sea: { frac: 0.35, rho: 450, cost: 6e-6 }, air: { frac: 0.30, rho: 120, cost: 9e-5 },
  space: { frac: 0.12, rho: 150, cost: 2e-4 }, cyber: { frac: 0.20, rho: 400, cost: 2e-5 }, structure: { frac: 0.40, rho: 900, cost: 4e-6 } };
const MOBILITY = { // rolling resistance, hard mechanical speed cap (m/s), terrain speed multipliers
  tracked: { crr: 0.09, vmax: 21, /* ~75 km/h cross-country */ terrain: { p: 1, f: 0.7, m: 0.4, d: 0.8, u: 0.8 } },
  wheeled: { crr: 0.05, vmax: 14, /* ~50 km/h cross-country convoy pace */ terrain: { p: 1, f: 0.5, m: 0.3, d: 0.7, u: 0.9 } },
  legs:    { crr: 0.25, vmax: 2.2, terrain: { p: 1, f: 0.85, m: 0.6, d: 0.7, u: 0.85 } },
};
const WEAPONS = { // pen = penetration coefficient (mm RHA per sqrt(kJ)), kg = launcher mass per kJ of shot energy, per-shot mass per kJ
  none: { pen: 0, kgPerKj: 0, ammoKgPerKj: 0 },
  kinetic: { pen: 6, kgPerKj: 0.30, ammoKgPerKj: 0.0025, vmax: 3000 },         // chemical guns; >3 km/s needs electric (railgun: energy from storage)
  railgun: { pen: 6, kgPerKj: 0.55, ammoKgPerKj: 0.0006, vmax: 8000, electric: true },
  explosive: { pen: 4, kgPerKj: 0.05, ammoKgPerKj: 1 / 4184 * 3, tnt: 4.184e6 }, // warhead + 2x mass for the guided carrier
  directed: { pen: 0.8, kgPerKj: 0.4, ammoKgPerKj: 0, electric: true, eff: 0.35 }, // lasers: 35% wall-plug efficiency, rest is heat
  ew: { pen: 0, kgPerKj: 0.3, ammoKgPerKj: 0, electric: true },
};
const ENGAGE_S = 600;          // seconds of firing per turn for thermal budgets
const DAY_S = 86400;
const OPS_HOURS = { land: 5.95, sea: 20, air: 2.3 }; // hours of movement per day (rest, refuel, maintenance, sortie length)

const BOUNDS = { // clamp() limits; anything outside is clamped (LLM/mutation output) or rejected (validate)
  powerKw: [0, 2e6], storageJ: [0, 1e16], 'armor.thicknessMm': [0, 2000], 'armor.coverage': [0, 1], payloadKg: [0, 5e6], crew: [0, 500], autonomy: [0, 1],
  'weapon.energyPerShotJ': [0, 1e10], 'weapon.shotsPerTurn': [0, 1000], 'weapon.rangeKm': [0, 5000], 'sensors.kw': [0, 1e5], count: [1, 1000],
  liftToDrag: [2, 25], 'orbit.altitudeKm': [160, 40000], 'orbit.isp': [50, 10000], 'orbit.propellantFrac': [0, 0.97], 'orbit.thrustToWeight': [0, 10],
  'cyber.computeKw': [0, 1e5], 'cyber.bandwidthGbps': [0, 1e4],
};
const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
function getPath(o, p) { return p.split('.').reduce((a, k) => (a == null ? undefined : a[k]), o); }
function setPath(o, p, v) { const ks = p.split('.'); let a = o; for (let i = 0; i < ks.length - 1; i++) a = a[ks[i]] ||= {}; a[ks.at(-1)] = v; }
function clampSpec(spec) {
  const s = JSON.parse(JSON.stringify(spec || {}));
  for (const [p, [lo, hi]] of Object.entries(BOUNDS)) { const v = getPath(s, p); if (typeof v === 'number') setPath(s, p, Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : lo))); }
  if (s.count != null) s.count = Math.round(s.count);
  if (s.crew != null) s.crew = Math.round(s.crew);
  if (typeof s.name === 'string') s.name = s.name.replace(/[^\w \-.]/g, '').slice(0, 32);
  return s;
}

// Speed (m/s) a ground vehicle sustains: P*eta_drive = (Crr*m*g + 0.5*rho*CdA*v^2)*v (solved by bisection)
function landSpeed(Pw, m, crr, CdA) { let lo = 0, hi = 400; for (let i = 0; i < 60; i++) { const v = (lo + hi) / 2; ((crr * m * G + 0.5 * RHO_AIR * CdA * v * v) * v > Pw ? (hi = v) : (lo = v)); } return lo; }

const cache = new Map();
function evaluate(specIn) {
  const key = JSON.stringify(specIn);
  const hit = cache.get(key); if (hit) return hit;
  const res = evaluateRaw(specIn);
  if (cache.size > 5000) cache.clear();
  cache.set(key, res); return res;
}
function reject(reasons, partial) { return { ok: false, reasons, ...(partial || {}) }; }

function evaluateRaw(spec) {
  const R = [];
  if (!spec || typeof spec !== 'object') return reject(['design must be an object']);
  const dom = spec.domain; if (!DOMAINS.includes(dom)) return reject([`unknown domain ${dom}`]);
  for (const [p, [lo, hi]] of Object.entries(BOUNDS)) { const v = getPath(spec, p); if (v == null) continue; if (typeof v !== 'number' || !Number.isFinite(v)) R.push(`${p} must be a finite number`); else if (v < lo || v > hi) R.push(`${p}=${v} outside [${lo}, ${hi}]`); }
  const pw = spec.power || {}; const src = SOURCES[pw.source || 'none'];
  if (pw.source && !src) R.push(`energy source "${pw.source}" is not physical (no free energy)`);
  if (spec.claims && typeof spec.claims.efficiency === 'number' && spec.claims.efficiency > 1) R.push('claimed efficiency above 100% violates conservation of energy (perpetual motion)');
  if (typeof pw.efficiency === 'number' && src && pw.efficiency > src.eta + 1e-9) R.push(`efficiency ${pw.efficiency} above the ${pw.source} limit ${src.eta} (conservation of energy)`);
  if (R.length) return reject(R);
  const Pkw = num(pw.kw), Ej = num(pw.storageJ), eta = src ? Math.min(src.eta, num(pw.efficiency, src.eta)) : 0;
  if (Pkw > 0 && !src) return reject(['power without an energy source (free energy)']);
  if (src && src.fixed && !['structure', 'cyber'].includes(dom)) return reject(['grid power only reaches fixed structures and datacenter cyber cells']);
  if (src && !src.storage && Ej > 0) return reject([`${pw.source} cannot store energy; add a battery or fuel source`]);
  if (src && src.storage && !src.rocket && Pkw > 0 && Ej <= 0 && dom !== 'space') return reject(['powerplant has no stored energy to run on (free energy)']);
  if (src && src.rocket && dom !== 'space') return reject(['rocket engines are for space designs']);

  // --- mass budget (conservation of mass). Total = components / (1 - structure fraction); armor depends on size (square-cube), iterate.
  const st = STRUCT[dom], mat = MATERIALS[(spec.armor && spec.armor.material) || 'none'];
  if (!mat) return reject([`unknown armor material ${spec.armor.material}`]);
  const thick = num(spec.armor && spec.armor.thicknessMm), cover = num(spec.armor && spec.armor.coverage, 0.35);
  const wpn = spec.weapon || {}, W = WEAPONS[wpn.kind || 'none']; if (!W) return reject([`unknown weapon kind ${wpn.kind}`]);
  const eShot = num(wpn.energyPerShotJ), shots = num(wpn.shotsPerTurn), eKj = eShot / 1000;
  const sensKw = num(spec.sensors && spec.sensors.kw), crew = num(spec.crew), auto = num(spec.autonomy), payload = num(spec.payloadKg);
  const cy = spec.cyber || {}, compKw = num(cy.computeKw), bw = num(cy.bandwidthGbps);
  const harvestKw = src && src.harvest ? Pkw : 0;
  const mPower = src ? (Pkw * 1000) / (src.P * (src.harvest && dom === 'space' ? 2 : 1)) : 0;
  const mStore = src && src.storage && src.E > 0 ? Ej / src.E : 0;
  const mWeapon = eKj * W.kgPerKj + eKj * W.ammoKgPerKj * shots * 3; // launcher + 3 turns of ammunition
  const mSensors = sensKw / 0.2;                 // 0.2 kW per kg of radar/optics
  const mCrew = crew * 500;                      // 90 kg person + life support, seat, protection
  const mAuto = auto * 60 + (auto > 0 ? 20 : 0); // compute + actuators
  const mCyber = compKw * 25 + bw * 8;           // servers 40 W/kg, network gear
  let m = 1000;
  let mArmor = 0, Lsize = 0;
  const base = mPower + mStore + mWeapon + mSensors + mCrew + mAuto + mCyber + payload;
  for (let i = 0; i < 40; i++) {
    Lsize = Math.cbrt(m / st.rho);                // characteristic length (m): square-cube
    mArmor = cover * 6 * Lsize * Lsize * (thick / 1000) * mat.rho;
    const next = (base + mArmor) / (1 - st.frac);
    if (Math.abs(next - m) < 1e-6 * m) { m = next; break; }
    m = next;
  }
  m = Math.max(m, 1);
  Lsize = Math.cbrt(m / st.rho);
  if (typeof spec.massKg === 'number' && spec.massKg + 1e-6 < m * 0.999) return reject([`declared mass ${spec.massKg} kg is below the sum of its components ${m.toFixed(0)} kg (conservation of mass)`]);
  if (m > 2e8) return reject(['over 200,000 t: no structure of this size can be fielded']);
  const prot = thick * (mat.rho / 7850) * mat.eff; // mm of rolled-steel equivalent

  // --- energy: weapons and sensors draw from stored energy (or harvest) over the engagement window
  const weaponJturn = eShot * shots;
  if (W.electric && weaponJturn > 0) {
    const avail = Ej * eta + harvestKw * 1000 * ENGAGE_S + (src && src.fixed ? Pkw * 1000 * ENGAGE_S : 0) + (src && src.kind === 'nuclear' ? 0 : 0) + (pw.source === 'nuclear' ? Pkw * 1000 * ENGAGE_S : 0);
    if (weaponJturn > avail) return reject([`weapon needs ${(weaponJturn / 1e6).toFixed(1)} MJ per turn but only ${(avail / 1e6).toFixed(1)} MJ is available (conservation of energy)`]);
  }
  if (wpn.kind === 'kinetic' || wpn.kind === 'railgun') {
    const proj = Math.max(0.05, num(wpn.projectileKg, eKj * W.ammoKgPerKj));
    const v = Math.sqrt((2 * eShot) / proj);
    if (v > W.vmax) return reject([`muzzle velocity ${v.toFixed(0)} m/s exceeds the ${wpn.kind} limit ${W.vmax} m/s (propellant gas / rail limits)`]);
    const maxRange = (v * v) / G / 1000 * 0.45; // vacuum range v^2/g with ~55% lost to drag
    if (num(wpn.rangeKm) > maxRange + 1e-9) return reject([`range ${wpn.rangeKm} km exceeds the ballistic limit ${maxRange.toFixed(1)} km`]);
  }
  if (wpn.kind === 'explosive' && num(wpn.rangeKm) > 0) {
    const carrierKg = eKj * W.ammoKgPerKj * 1000 / 3 * 2; // guided carrier mass per shot (kg)
    const maxR = 0.25 * (38e6 * 0.25 * 8) / G / 1000 * Math.log(1 / (1 - 0.35)); // Breguet-like with 35% fuel fraction, L/D 8
    if (num(wpn.rangeKm) > maxR) return reject([`missile range ${wpn.rangeKm} km beyond what its fuel fraction allows (${maxR.toFixed(0)} km)`]);
    if (carrierKg < 0) return reject(['bad carrier']);
  }
  if (wpn.kind === 'directed' && weaponJturn > 0) {
    // thermal: waste heat = E(1-eff)/eff; absorbed by structure heat capacity (900 J/kgK x 150 K) + radiated (h*A*dT over the engagement)
    const heat = weaponJturn * (1 - W.eff) / W.eff;
    const cap = m * 0.25 * 900 * 150 + 25 * (6 * Lsize * Lsize) * 150 * ENGAGE_S;
    if (heat > cap) return reject([`directed-energy waste heat ${(heat / 1e6).toFixed(1)} MJ per turn exceeds the thermal limit ${(cap / 1e6).toFixed(1)} MJ (it would melt)`]);
    if (num(wpn.rangeKm) > (dom === 'space' ? 1000 : 20)) return reject(['beam range beyond atmospheric/diffraction limit']);
  }

  // --- mobility
  let vMs = 0, rangeKm = 0, kmDay = 0, mobility = null, terrain = null;
  const Pshaft = Pkw * 1000 * (src && !src.harvest ? 1 : 1);
  if (dom === 'land') {
    mobility = MOBILITY[spec.mobility || 'wheeled']; if (!mobility) return reject([`unknown mobility ${spec.mobility}`]);
    terrain = mobility.terrain;
    if (spec.mobility === 'legs') { vMs = Math.min(mobility.vmax, Pkw > 0 ? 2.2 : 1.4); if (m / Math.max(1, crew) > 400) return reject(['legs cannot carry this load (over 400 kg per walker)']); }
    else {
      if (Pkw <= 0) return reject(['a land vehicle needs power to move']);
      if (spec.mobility === 'wheeled' && m > 60000) return reject(['wheeled ground pressure too high above 60 t (bogs down)']);
      const CdA = 0.9 * Lsize * Lsize;
      vMs = Math.min(mobility.vmax, landSpeed(Pshaft * 0.75, m, mobility.crr, CdA));
      const F = mobility.crr * m * G + 0.5 * RHO_AIR * CdA * vMs * vMs;
      rangeKm = src.harvest ? 1e9 : (Ej * eta * 0.75) / F / 1000;
    }
    kmDay = Math.min(vMs * 3.6 * OPS_HOURS.land, rangeKm || 1e9);
  } else if (dom === 'air') {
    const LD = Math.max(2, Math.min(25, num(spec.liftToDrag, 12)));
    const D = (m * G) / LD;
    const vPow = (Pshaft * 0.8) / D;
    const cap = (spec.supersonic ? 2.5 : (pw.source === 'jet' ? 0.9 : 0.6)) * MACH1;
    if (spec.supersonic && pw.source !== 'jet') return reject(['supersonic flight needs a jet engine']);
    const LDeff = spec.supersonic ? LD / 2 : LD;
    vMs = Math.min(cap, (Pshaft * 0.8) / ((m * G) / LDeff));
    if (vMs < 25) return reject([`power-to-weight too low to fly (${(Pkw / (m / 1000)).toFixed(1)} kW/t gives ${vMs.toFixed(1)} m/s)`]);
    if (src && src.storage && src.E > 0 && src.E < 1e9) {
      // Breguet: R = eta * (L/D) * (E/g) * ln(m0/m1) for fuel; battery: R = E*eta*(L/D)/(m g)
      rangeKm = pw.source === 'battery' ? (Ej * eta * 0.8 * LDeff) / (m * G) / 1000 : eta * 0.8 * LDeff * (src.E / G) * Math.log(m / Math.max(1, m - mStore)) / 1000;
    } else rangeKm = src && src.harvest ? 40000 : 1e6;
    kmDay = Math.min(vMs * 3.6 * OPS_HOURS.air, rangeKm);
    void vPow;
  } else if (dom === 'sea') {
    const disp = m / 1000;                          // tonnes
    const Lwl = 3.5 * Lsize;                        // waterline length from bulk (slender hull)
    const vHull = 0.4 * Math.sqrt(G * Lwl) * 1.2;   // Froude ~0.48 (semi-displacement)
    const vKn = Math.cbrt((Pkw * 0.7 * 400) / Math.pow(disp, 2 / 3)); // admiralty coefficient 400
    vMs = Math.min(vHull, vKn * 0.5144);
    if (Pkw <= 0) return reject(['a ship needs power to move']);
    const Pused = Math.pow(vMs / 0.5144, 3) * Math.pow(disp, 2 / 3) / 400 / 0.7 * 1000;
    rangeKm = src.harvest ? 1e9 : (Ej * eta) / Math.max(1, Pused) * vMs / 1000;
    kmDay = Math.min(vMs * 3.6 * OPS_HOURS.sea, rangeKm);
  } else if (dom === 'space') {
    const o = spec.orbit || {}; const isp = num(o.isp), pf = num(o.propellantFrac), tw = num(o.thrustToWeight);
    const ispMax = src && src.rocket ? (src.ispMax || Math.sqrt(2 * src.eta * src.E) / G) : 0;
    if (!src || !src.rocket) return reject(['space designs need a rocket propulsion source (chemical_rocket or nuclear_thermal)']);
    if (isp > ispMax + 1e-6) return reject([`Isp ${isp} s exceeds the ${pw.source} limit ${ispMax.toFixed(0)} s (exhaust energy cannot exceed the energy released)`]);
    if (tw < 1.2) return reject([`thrust-to-weight ${tw} cannot lift off (needs >= 1.2)`]);
    const dv = isp * G * Math.log(1 / Math.max(1e-6, 1 - pf));
    const alt = num(o.altitudeKm, 500) * 1000; const need = LEO_DV + Math.max(0, (Math.sqrt(3.986e14 / R_EARTH) - Math.sqrt(3.986e14 / (R_EARTH + alt))) * 1.4);
    if (dv < need) return reject([`delta-v ${dv.toFixed(0)} m/s is below the ${need.toFixed(0)} m/s needed to reach a ${(alt / 1000).toFixed(0)} km orbit (rocket equation)`]);
    // propellant fraction of the launch mass: the fielded payload is what reaches orbit
    m = m / Math.max(0.03, 1 - pf);
  } else if (dom === 'structure' || dom === 'cyber') { vMs = 0; kmDay = 0; }
  if (num(spec.claims && spec.claims.speedKmh) * 1000 / 3600 >= C_LIGHT || vMs >= C_LIGHT) return reject(['faster than light']);
  if (spec.claims && typeof spec.claims.speedKmh === 'number' && spec.claims.speedKmh / 3.6 > vMs * 1.001 + 1e-9) return reject([`claimed ${spec.claims.speedKmh} km/h but power and drag allow only ${(vMs * 3.6).toFixed(1)} km/h`]);
  if (spec.claims && typeof spec.claims.rangeKm === 'number' && spec.claims.rangeKm > rangeKm * 1.001 + 1e-9) return reject([`claimed range ${spec.claims.rangeKm} km but stored energy allows only ${rangeKm.toFixed(0)} km`]);
  if (dom === 'cyber') { if (compKw <= 0) return reject(['a cyber design needs compute']); if (!src || (Pkw < compKw)) return reject([`compute draws ${compKw} kW but the design supplies ${Pkw} kW`]); }

  // --- derived costs (M$ per platform) and stats
  const count = Math.max(1, Math.round(num(spec.count, 1)));
  const subsystems = [Pkw > 0, Ej > 0, thick > 0, eShot > 0, sensKw > 0, crew > 0, auto > 0, compKw > 0, payload > 0].filter(Boolean).length;
  const speedPremium = 1 + Math.max(0, vMs / MACH1 - 0.8) * 1.5;
  const cost = (m * st.cost + mArmor * mat.cost + (src ? Pkw * src.kw + (Ej / 1e6) * src.mj : 0) + eKj * 0.00002 + (eKj * shots * 3) * (W.ammoKgPerKj * 2e-5)
    + sensKw * 0.01 + crew * 0.15 + auto * 0.8 + compKw * 0.03 + bw * 0.002 + payload * 2e-6) * (1 + 0.12 * subsystems) * speedPremium;
  const crewEff = Math.min(1, 0.55 + 0.12 * Math.min(crew, 3) + 0.45 * auto);
  const fire = eKj > 0 && shots > 0 ? Math.pow(eKj * shots, 0.35) * crewEff : 0;
  const pen = (W.pen || 0) * Math.sqrt(eKj);
  const troops = payload / 120;
  const tough = Math.sqrt(m / 1000) * (1 + prot / 250) + 0.15 * troops;
  const sensorKm = dom === 'space' ? Math.min(Math.sqrt(2 * R_EARTH * num(spec.orbit && spec.orbit.altitudeKm, 500) * 1000) / 1000, 40 * Math.pow(Math.max(sensKw, 0.01), 0.25) * 30)
    : 40 * Math.pow(Math.max(sensKw, 0.01), 0.25) * (dom === 'air' ? 1.6 : 1);
  let wRange = num(wpn.rangeKm);
  if (wpn.kind === 'ew') wRange = Math.min(wRange || sensorKm, sensorKm);
  // upkeep per platform per day: fuel burned (J) and crew; M$
  const burnJ = src && src.storage && src.E < 1e9 ? Math.min(Ej, (Pkw * 1000 * 0.35) * OPS_HOURS.land * 3600) : 0;
  const upkeep = burnJ / 38e6 * 1.0e-6 * 1.2 + crew * 0.0006 + (Pkw * 1e-6) + cost * 0.0015;
  const rdTurns = Math.max(2, Math.round(2 + Math.log2(1 + cost) + subsystems * 0.6 + (dom === 'space' ? 4 : 0) + (wpn.kind === 'directed' || wpn.kind === 'railgun' ? 3 : 0)));
  return {
    ok: true, reasons: [], domain: dom, massKg: m, sizeM: Lsize, protMm: prot, armorKg: mArmor, speedMs: vMs, rangeKm, kmPerDay: kmDay, terrain,
    penMm: pen, firepower: fire, toughness: tough, sensorKm, weaponRangeKm: wRange, costM: cost, upkeepM: upkeep, rdTurns, count,
    weaponKind: wpn.kind || 'none', ew: wpn.kind === 'ew' ? eKj * shots : 0, troops, autonomy: auto, crew,
    cyberBots: dom === 'cyber' ? Math.min(3, Math.min(Math.round(2 * Math.log2(1 + compKw / 50)), Math.floor(bw / 2))) : 0,
    airDefense: (wpn.kind === 'directed' || wpn.kind === 'ew' || (wpn.kind === 'kinetic' && shots >= 50)) && sensKw > 0 ? fire * 0.5 : 0,
  };
}
module.exports = { evaluate, evaluateRaw, clampSpec, BOUNDS, SOURCES, MATERIALS, STRUCT, MOBILITY, WEAPONS, DOMAINS, C_LIGHT, G, LEO_DV, OPS_HOURS, ENGAGE_S, getPath, setPath };
