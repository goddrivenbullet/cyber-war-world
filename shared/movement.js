'use strict';
// Physical movement model (pure, deterministic).
//  - a turn is TURN_DAYS days (default 1), split into STEPS_PER_TURN time steps
//  - every unit type has a road/open-ground speed in km per day
//  - every terrain has a speed multiplier (how much of that speed survives)
//  - a hex is HEX_KM km across (centre to centre)
//  - leftover movement is carried from turn to turn as a fraction (0..1) of one hex
const TURN_DAYS = 1, STEPS_PER_TURN = 4;
const US_WIDTH_KM = 4500; // continental US west-east span; sets hex size from map width
const hexKm = (W) => US_WIDTH_KM / W;

const SPEED_KMD = { inf: 300, armor: 450, drone: 800 };   // operational advance rates (motorised/mechanised), km per day          // km/day
const TERRAIN_SPEED = { p: 1.0, f: 0.7, m: 0.4, d: 0.8, u: 0.8 }; // multipliers

function dayBudgetKm(type, terrain, days = TURN_DAYS) { return (SPEED_KMD[type] || 30) * (TERRAIN_SPEED[terrain] ?? 1) * days; }

// Advance a unit along `path` (list of tile indices, not including its current tile).
// enterCost(tile) -> terrain multiplier of entering that tile (cost relative to plains).
// Returns { steps:[tiles entered], progress: leftover hex fraction, blockedAt }.
// Advance a unit along `path` (tiles to enter, in order, excluding its current tile).
// budget(km) = kmPerDay * days + carried progress. Each time step releases an equal share of the
// fresh daily budget; entry into a hex needs HEX_KM / terrainMultiplier km of effort. Leftover
// effort below one hex is returned as `progress` (fraction 0..1 of a hex) and carried over.
// blocked(tile) -> true stops the unit before that tile (e.g. enemy occupant).
function advance(path, opts) {
  const { kmPerDay, hexKm: hk, terrainMult, days = TURN_DAYS, steps = STEPS_PER_TURN, progress = 0, blocked = null } = opts;
  const fresh = kmPerDay * days;
  let pool = progress * hk;              // km of effort banked from earlier turns
  let released = 0;
  const entered = []; let i = 0, stopped = false;
  for (let s = 0; s < steps && !stopped; s++) {
    const upTo = (fresh * (s + 1)) / steps;
    pool += upTo - released; released = upTo;
    while (i < path.length) {
      const next = path[i];
      if (blocked && blocked(next)) { stopped = true; break; }
      const need = hk / Math.max(0.05, terrainMult(next));
      if (pool + 1e-9 >= need) { pool -= need; i++; entered.push(next); } else break;
    }
  }
  return { steps: entered, progress: Math.max(0, pool) / hk };
}
module.exports = { daysPerTurn: TURN_DAYS, TURN_DAYS, STEPS_PER_TURN, US_WIDTH_KM, hexKm, SPEED_KMD, TERRAIN_SPEED, dayBudgetKm, advance };
