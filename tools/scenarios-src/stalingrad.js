'use strict';
// Stalingrad - Operation Uranus, 19-23 November 1942. red = the Red Army's counter-offensive (attacker, historical winner), blue = the Axis (Germany, Romania; the weaker side: overstretched, with weak Romanian flank armies).
const { Geo } = require('../scenario-geo');
module.exports = function build() {
  const g = new Geo({ W: 23, H: 30, hexKm: 9, lon0: 42.3, lat0: 49.7 });
  g.land([[42.0, 49.9], [45.5, 49.9], [45.5, 47.4], [42.0, 47.4]]);
  g.sea([[45.28, 49.9], [45.2, 49.75], [44.87, 49.2], [44.68, 48.9], [44.58, 48.7], [44.62, 48.5], [44.8, 48.2], [45.0, 47.9], [45.2, 47.6], [45.3, 47.3], [46.0, 47.3], [46.0, 49.9]]); // the Volga
  g.disc('.', 44.55, 48.42, 6); g.disc('.', 44.5, 48.18, 6); g.disc('.', 44.45, 47.95, 6);                       // Sarpa - Tsatsa - Barmantsak lakes (the southern defile)
  g.band('u', [[44.5, 48.86], [44.48, 48.72], [44.44, 48.56]], 9);                                                 // the city along the Volga bank
  g.disc('f', 43.95, 48.45, 18); g.disc('f', 43.2, 47.8, 20); g.band('f', [[42.5, 49.6], [42.75, 49.45], [43.1, 49.3]], 14); // Yergeni uplands, Don bluffs
  g.disc('m', 44.537, 48.742, 6);                                                                                  // Mamayev Kurgan and the heights
  g.disc('d', 43.0, 48.3, 22);                                                                                     // dry steppe
  g.dc('Serafimovich bridgehead', 42.72, 49.57, 'red', { capital: true, fw: 22 });
  g.dc('Kletskaya bridgehead', 43.06, 49.31, 'red', { fw: 18 });
  g.dc('Beketovka (southern wing)', 44.45, 48.62, 'red', { fw: 18 });
  g.dc('Mamayev Kurgan (62nd Army)', 44.537, 48.742, 'red', { fw: 30, ids: 2, keepTerrain: true });
  g.dc('Sarpa lakes defile', 44.55, 48.3, 'red');
  g.dc('Stalingrad (city centre)', 44.5, 48.7, 'blue', { fw: 22, ids: 2 });
  g.dc('Gumrak airfield (6th Army HQ)', 44.347, 48.782, 'blue', { capital: true, fw: 22 });
  g.dc('Kalach-na-Donu (Don bridge)', 43.517, 48.7, 'blue', { fw: 20, ids: 2 });
  g.dc('Perelazovsky (22nd Panzer)', 42.57, 49.13, 'blue');
  g.dc('Oblivskaya (Romanian rear)', 42.5, 48.54, 'blue');
  g.dc('Vertyachy (Don crossing)', 43.9, 48.93, 'blue');
  g.dc('Kotelnikovo (4th Panzer Army)', 43.15, 47.63, 'blue');
  g.region('Don bend', 42.7, 49.3).region('Kletskaya', 43.1, 49.2).region('Kalach', 43.5, 48.7).region('Stalingrad', 44.45, 48.75).region('Karpovka', 44.1, 48.4).region('Southern steppe', 43.8, 47.9).region('Chir', 42.6, 48.6);
  g.ownPoly('red', [[42.0, 49.9], [43.3, 49.9], [43.2, 49.45], [42.9, 49.3], [42.6, 49.3], [42.0, 49.4]]);
  g.ownPoly('red', [[44.4, 48.75], [44.7, 48.75], [44.7, 48.6], [44.4, 48.6], [44.3, 48.35], [44.8, 48.35], [44.8, 47.9], [44.2, 47.9], [44.2, 48.5]]);
  for (const [lo, la, r] of [[44.5, 48.7, 22], [44.35, 48.78, 20], [43.52, 48.7, 22], [42.57, 49.13, 22], [42.5, 48.54, 22], [43.9, 48.93, 18], [43.15, 47.63, 22], [42.75, 49.2, 25], [44.4, 48.0, 18]]) g.ownDisc('blue', lo, la, r);
  // Red Army: Southwestern + Don + Stalingrad Fronts
  g.line('red', 'armor', '5th Tank Army (Romanenko)', 3, 42.72, 49.55);
  g.line('red', 'inf', '21st Army (Chistyakov)', 3, 43.05, 49.35);
  g.line('red', 'inf', '1st Guards / 65th Army', 2, 42.9, 49.5);
  g.line('red', 'ifv', '4th Cavalry Corps', 1, 44.5, 48.4);
  g.line('red', 'armor', '4th Mechanised Corps (51st Army)', 1, 44.5, 48.3);
  g.line('red', 'inf', '51st Army (Trufanov)', 2, 44.45, 48.25);
  g.line('red', 'inf', '64th Army (Shumilov)', 2, 44.4, 48.55);
  g.line('red', 'inf', '62nd Army (Chuikov) in the city', 3, 44.5, 48.74);
  g.line('red', 'mlrs', 'Katyusha rocket regiments', 2, 43.0, 49.35);
  g.line('red', 'spg', 'Artillery of the breakthrough (3,500 guns)', 3, 42.85, 49.45);
  g.line('red', 'drone', '17th / 16th Air Armies', 2, 42.9, 49.6);
  // Axis
  g.line('blue', 'inf', '3rd Romanian Army (Dumitrescu)', 4, 42.75, 49.25);
  g.line('blue', 'inf', '4th Romanian Army (south)', 2, 44.4, 48.0);
  g.line('blue', 'inf', '6th Army infantry (Paulus)', 5, 44.45, 48.7);
  g.line('blue', 'armor', '14th / 24th Panzer Divisions (in the city)', 2, 44.35, 48.75);
  g.line('blue', 'armor', '22nd Panzer Division', 1, 42.6, 49.1);
  g.line('blue', 'armor', '29th Motorised / 4th Panzer Army', 1, 43.2, 47.7);
  g.line('blue', 'spg', 'Axis artillery', 2, 44.3, 48.78);
  g.line('blue', 'drone', 'Luftflotte 4', 2, 44.34, 48.8);
  const weak = (a) => a.forEach((u) => { if (/Romanian/.test(u.name)) u.hp = 6.5; });
  weak(g.forces.blue);
  return {
    id: 'stalingrad', name: 'Stalingrad: Operation Uranus', seed: 1942, turnLimit: 700, credits: { red: 12, blue: 12 }, reinforce: { red: { perTurn: 1.5, until: 50 } }, weakerSide: 'blue', historicalWinner: 'red',
    map: g.mapJson({ turnDays: 0.09 }), forces: g.forces,
    objectives: [{ type: 'capture', side: 'red', dcs: [7], note: 'Close the ring at Kalach-na-Donu' }, { type: 'hold', side: 'blue', dcs: [7], note: 'Keep the Don bridge open' }],
    victory: [{ type: 'elimination' }, { type: 'hold_by_turn', side: 'red', dcs: [7, 6], turn: 400 }, { type: 'hold_until', side: 'blue', dcs: [7, 5], turn: 60 }],
    _geo: g,
  };
};
