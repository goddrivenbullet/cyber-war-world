# Engineering and physics (R&D)

Inside the sealed arena anything may be built except what real physics forbids. Units are **designs**:
parametric specs that `shared/physics.js` checks and turns into numbers, and `shared/designs.js` turns into
fielded game stats. All of it is simulation data; nothing leaves the arena.

## Design spec

```json
{ "name": "Armoured bn", "domain": "land", "mobility": "tracked",
  "power":   { "source": "turbine", "kw": 1100, "storageJ": 9.5e10 },
  "armor":   { "material": "composite", "thicknessMm": 550, "coverage": 0.25 },
  "weapon":  { "kind": "kinetic", "energyPerShotJ": 1e7, "shotsPerTurn": 20, "rangeKm": 4 },
  "sensors": { "kw": 0.5 }, "crew": 4, "autonomy": 0.1, "payloadKg": 0, "count": 30 }
```

| field | meaning |
|---|---|
| `domain` | `land` `sea` `air` `space` `cyber` `structure` |
| `mobility` | land only: `wheeled` `tracked` `legs` |
| `power.source` | `diesel` `turbine` `jet` `battery` `nuclear` `solar` `grid` `chemical_rocket` `nuclear_thermal` (anything else is rejected as free energy) |
| `power.kw`, `power.storageJ` | powerplant output; stored energy |
| `armor` | material, thickness (mm), fraction of the surface covered |
| `weapon.kind` | `kinetic` `railgun` `explosive` `directed` `ew` |
| `sensors.kw` | radar/optics power |
| `crew`, `autonomy` (0-1), `payloadKg` (troops/cargo) | |
| `count` | platforms in one fielded formation (1-1000) |
| `liftToDrag` | air only (2-25), `supersonic` flag needs a jet |
| `orbit` | space: `altitudeKm`, `isp`, `propellantFrac`, `thrustToWeight` |
| `cyber` | `computeKw`, `bandwidthGbps` |
| `claims` | optional `speedKmh`, `rangeKm`, `efficiency`; checked against the physics |
| `massKg` | optional; must not be below the sum of the parts |

Numbers outside `BOUNDS` are rejected by the validator; LLM and mutation output is clamped to them first.

## Constants

g = 9.80665 m/s², c = 299,792,458 m/s, air density 1.225 kg/m³, Mach 1 = 343 m/s, Earth radius 6371 km,
LEO delta-v from the ground 9.4 km/s (gravity and drag losses included).

| source | usable J/kg stored | W/kg powerplant | max efficiency |
|---|---|---|---|
| diesel | 38e6 | 400 | 0.40 |
| turbine | 38e6 | 1500 | 0.30 |
| jet | 38e6 | 5000 | 0.32 |
| battery | 0.8e6 | 4000 | 0.90 |
| nuclear | 3.9e12 (fuel) | 60 (reactor + shielding) | 0.33 |
| solar | (harvest) | 80 (x2 in space) | 1 |
| grid | (datacenter feed, fixed only) | 2000 | 0.95 |
| chemical_rocket | 13.4e6 | 50000 | 0.75 |
| nuclear_thermal | 3.9e12 | 3000 | 0.5, Isp <= 950 s |

| armor | density kg/m³ | RHA-equivalent mass efficiency |
|---|---|---|
| steel | 7850 | 1.0 |
| aluminum | 2700 | 1.1 |
| titanium | 4500 | 1.3 |
| ceramic | 3900 | 2.2 |
| composite | 1800 | 2.0 |

Structure mass fraction / bulk density: land 0.30 / 700, sea 0.35 / 450, air 0.30 / 120, space 0.12 / 150,
cyber 0.20 / 400, structure 0.40 / 900. Rolling resistance: tracked 0.09, wheeled 0.05, legs 0.25;
cross-country caps: tracked 21 m/s, wheeled 14 m/s, legs 2.2 m/s. Hours of movement per day: land 5.95,
sea 20, air 2.3 (sortie).

## Formulas

**Mass (conservation of mass).** Components: powerplant `kW*1000/(W/kg)`, energy storage `storageJ/(J/kg)`,
weapon `E_kJ*launcher + 3 turns of ammunition`, sensors `kW/0.2`, crew `500 kg` each (person + life support),
autonomy `60*a + 20 kg`, cyber `25 kg/kW + 8 kg/Gbps`, payload. Armour depends on size (square-cube):
`L = cbrt(m/rho_bulk)`, `armorKg = coverage * 6 L^2 * thickness * rho_material`. Total mass solves
`m = (components + armor(m)) / (1 - structureFraction)` by fixed-point iteration. A declared `massKg` below
this is rejected. Protection `RHAe(mm) = thickness * rho_material/7850 * efficiency`.

**Energy (conservation of energy).** Unknown sources, efficiencies above the source limit or above 100%,
a fuel-burning powerplant with no stored energy, or storing energy in solar/grid are rejected. Electric
weapons (railgun, directed energy, EW) must draw `E_shot * shots` per turn from
`storageJ*eta + harvest*600 s` (grid/nuclear: `kW*600 s`).

**Land speed** (power-to-weight + rolling resistance + aerodynamic drag):
`P * 0.75 = (Crr m g + 0.5 rho CdA v^2) v`, `CdA = 0.9 L^2`, solved for `v`, capped by the running gear.
Range on stored energy `R = storageJ * eta * 0.75 / F_resist`. **km/day = min(v * hours/day, R)** feeds
the movement model (shared/movement.js: time steps, hex size in km, terrain multipliers of that running gear,
progress carried between turns). More armour => more mass => more rolling resistance => slower.

**Air** (Breguet): drag `D = m g/(L/D)`; cruise `v = P*0.8/D`, capped at Mach 0.6 (prop), 0.9 (jet), 2.5
(supersonic jet, L/D halved). Below 25 m/s it cannot fly. Fuel range `R = eta*0.8*(L/D)*(E/g)*ln(m0/m1)`,
battery range `R = E*eta*0.8*(L/D)/(m g)`.

Wheeled vehicles above 60 t are rejected (ground pressure); legs carry at most 400 kg per walker.
Sensor range `40 * kW^0.25` km (x1.6 airborne).

**Sea**: hull speed `v = 0.48 sqrt(g * 3.5 L)` (Froude ~0.48), admiralty power law
`v_kn = cbrt(P_kW * 0.7 * 400 / disp_t^(2/3))`, the lower wins.

**Weapons.** Kinetic: muzzle velocity `v = sqrt(2E/m_projectile)` capped at 3 km/s (chemical) or 8 km/s
(railgun); range limit `0.45 v^2/g`. Explosive: TNT 4.184 MJ/kg; guided carrier range <= `0.25*(38e6*0.25*8/g)*ln(1/0.65)` ~ 835 km
(Breguet with 35% fuel fraction, L/D 8). Directed energy: 35% wall-plug efficiency, waste heat `E(1-eff)/eff` per turn must
fit the structure's heat capacity (25% of mass x 900 J/kgK x 150 K) plus radiated heat (25 W/m²K x area x
150 K x 600 s); beam range <= 20 km in atmosphere (1000 km in space). EW only harms autonomous systems.
Penetration `pen(mm) = k * sqrt(E_shot_kJ)` (kinetic 6, explosive 4, directed 0.8).

**Space** (rocket equation): `dv = Isp g0 ln(1/(1-propellantFrac))` must reach `9.4 km/s` plus the orbit-raise
to the chosen altitude; exhaust energy cannot exceed the energy released, so
`Isp <= sqrt(2 eta E)/g0` (about 457 s for chemical), nuclear thermal <= 950 s; thrust-to-weight >= 1.2 to lift
off. Fielded orbital platforms are not map units: their footprint follows a drifting ground track, low orbits
decay (hp -0.15/turn), sensor footprint = min(horizon `sqrt(2 R h)`, sensor range), they never count toward
"alive" and can be hit by missile strikes when overhead.

**Cyber**: compute and bandwidth bound the effect: `bots = min(3, round(2 log2(1 + computeKw/50)), floor(Gbps/2))`;
compute must be powered (`kW >= computeKw`); all cyber cells of a side add at most 4 bots; a cell dies if its
datacenter is lost.

**No FTL**: any derived or claimed speed >= c is rejected; claims above what power and drag allow are rejected.

## Cost, R&D time, upkeep (per platform, M$)
`cost = (m*structural$/kg + armorKg*material$/kg + kW*$kW + MJ*$MJ + weapon + sensors + 0.15*crew + 0.8*autonomy
+ 0.03*computeKw + ...) * (1 + 0.12*subsystems) * (1 + 1.5*max(0, Mach-0.8))`.
R&D turns `= round(2 + log2(1+cost) + 0.6*subsystems (+4 space, +3 railgun/directed))`.
Upkeep = fuel burned per day + crew + maintenance (0.15% of cost).

## Fielded stats (shared/designs.js)
A unit is a formation of `count` platforms plus 0.6 credits of command/logistics overhead; at most 15 credits
(a brigade). Calibrated once so the starting armoured battalion is hp 14 / atk 7 / cost 6:
`hp = k_hp * count * (sqrt(m_t) * (1 + RHAe/250) + 0.15*troops) * exposure` (troops = payloadKg/120) (exposure: land/sea 1, structure 1.6,
air 4, space 6: what the enemy can actually engage), `atk = k_atk * count * (E_shot_kJ*shots)^0.35 * crewFactor`,
`cost = 0.6 + k_cost * count * cost_M$`, `upkeep = k_up * count * upkeep_M$` (k_up makes the armoured battalion 0.2/turn). In combat, damage is scaled by
`clamp(sqrt(pen/(RHAe+20)), 0.35, 1.25)`. Vision = 2 + sensorKm/hexKm (+2 airborne). Strike reach: aircraft
1 + weaponKm/hexKm; artillery, ships weaponKm/hexKm; orbital footprint/hexKm.
Design stats are cached by spec, so a turn never re-runs the physics.

## R&D rules (identical for both sides)
* order `research: [{ spec }]`, at most one project at a time; price `3 + 0.6*cost + 0.4*rdTurns` credits up
  front; finished after `rdTurns` turns; enters only that side's library (ids `x1`, `x2`, ...).
* builds reference a library id (`{ design: 'x3', dc }`); starting ids `inf`, `armor`, `drone`.
* AI: every 4 turns, mutates its own library (16 candidates, 1-3 knobs, x0.64-1.57, sometimes material or
  running gear), plus designs remembered from earlier matches and an optional LLM proposal; it researches the
  best one only if it beats its parent's value per credit by 5%. Doctrine seeds: cyber -> a cyber cell,
  ground -> an air-defence site.
* AI value per credit (search only, not rules): `sqrt(atk*hp) * (kmPerDay/300)^0.3 * (1 + 0.25*min(3, weaponKm/hexKm))
  * (1 + 0.3*min(1, RHAe/300)) / (cost + 4*upkeep)`; cyber cells `3*bots/cost`.
* Memory keeps each side's 6 best fielded designs (`data/memory/<side>.json`), re-validated on every load.
