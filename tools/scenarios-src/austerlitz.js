'use strict';
// Austerlitz, 2 December 1805. red = the Russo-Austrian Allies (attacker, historical loser, more numerous), blue = Napoleon's French (defender, historical winner, the weaker side on paper).
const { Geo } = require('../scenario-geo');
module.exports = function build() {
  const g = new Geo({ W: 20, H: 14, hexKm: 3, lon0: 16.45, lat0: 49.34 });
  g.land([[16.3, 49.5], [17.4, 49.5], [17.4, 48.9], [16.3, 48.9]]);
  g.disc('.', 16.74, 49.06, 3.2); g.disc('.', 16.79, 49.03, 3.0);                          // the frozen Satschan and Menitz ponds
  g.over('f', [[16.95, 49.3], [17.28, 49.3], [17.28, 49.24], [16.95, 49.24]]); // Bosenitz woods
  g.disc('f', 16.95, 49.1, 5); g.disc('f', 16.55, 49.1, 5);
  g.disc('m', 16.77, 49.128, 4.2); g.disc('m', 16.74, 49.18, 2.4); g.disc('m', 16.70, 49.14, 2.4);   // Pratzen Heights, Zuran, Santon
  g.band('f', [[16.72, 49.095], [16.73, 49.14], [16.74, 49.17]], 3);                                  // the Goldbach valley (streams, orchards, villages)
  g.dc('Pratzen Heights', 16.77, 49.128, 'red', { fw: 26, ids: 2, capital: true, keepTerrain: true });
  g.dc('Austerlitz (Slavkov)', 16.876, 49.153, 'red', { capital: true });
  g.dc('Rausnitz (Rousinov)', 16.89, 49.205, 'red');
  g.dc('Wischau (Vyskov)', 17.0, 49.277, 'red');
  g.dc('Zuran Hill (Napoleon HQ)', 16.739, 49.18, 'blue', { fw: 24, ids: 2, capital: true, keepTerrain: true });
  g.dc('Telnitz-Sokolnitz', 16.72, 49.108, 'blue', { fw: 10, ids: 1 });
  g.dc('Santon Hill', 16.70, 49.14, 'blue', { fw: 16, keepTerrain: true });
  g.dc('Brunn (Brno)', 16.608, 49.192, 'blue', { capital: true });
  g.dc('Raigern road (to Vienna)', 16.62, 49.07, 'blue');
  g.region('Pratzen', 16.78, 49.13).region('Goldbach', 16.69, 49.1).region('Brunn', 16.55, 49.2).region('Austerlitz', 16.92, 49.15).region('Olmutz road', 17.1, 49.28).region('Zuran', 16.72, 49.21);
  g.ownPoly('red', [[16.75, 49.5], [17.4, 49.5], [17.4, 48.9], [16.76, 48.9], [16.76, 49.2]]); g.ownRest('blue');
  // Allies: four columns on the Pratzen / Goldbach, Guard and cavalry, Bagration in the north
  g.line('red', 'inf', 'Dokhturov column', 2, 16.78, 49.12);
  g.line('red', 'inf', 'Langeron column', 2, 16.79, 49.13);
  g.line('red', 'inf', 'Przybyszewski column', 2, 16.8, 49.125);
  g.line('red', 'inf', 'Kollowrat / Miloradovich column', 3, 16.8, 49.14);
  g.line('red', 'inf', 'Bagration advance guard', 2, 16.86, 49.2);
  g.line('red', 'ifv', 'Liechtenstein cavalry', 3, 16.86, 49.17);
  g.line('red', 'ifv', 'Kienmayer hussars', 2, 16.75, 49.095);
  g.line('red', 'armor', 'Russian Imperial Guard', 2, 16.9, 49.155);
  g.line('red', 'spg', 'Allied artillery', 3, 16.83, 49.14);
  // French
  g.line('blue', 'inf', 'Soult IV Corps (St-Hilaire, Vandamme)', 4, 16.74, 49.145);
  g.line('blue', 'inf', 'Lannes V Corps', 3, 16.74, 49.2);
  g.line('blue', 'inf', 'Bernadotte I Corps', 2, 16.73, 49.17);
  g.line('blue', 'inf', 'Legrand division at Telnitz', 1, 16.72, 49.108);
  g.line('blue', 'inf', 'Davout III Corps (marching from Vienna)', 2, 16.63, 49.05);
  g.line('blue', 'ifv', 'Murat cavalry reserve', 4, 16.73, 49.19);
  g.line('blue', 'armor', 'Imperial Guard (Old Guard)', 2, 16.72, 49.175);
  g.line('blue', 'spg', 'Grande Batterie', 3, 16.735, 49.16);
  return {
    id: 'austerlitz', name: 'Austerlitz', seed: 1805, turnLimit: 700, credits: { red: 12, blue: 12 }, reinforce: { blue: { perTurn: 1, until: 40 } }, weakerSide: 'blue', historicalWinner: 'blue',
    map: g.mapJson({ turnDays: 0.03 }), forces: g.forces,
    objectives: [{ type: 'hold', side: 'red', dcs: [0, 1], note: 'Hold the Pratzen Heights and Austerlitz' }, { type: 'capture', side: 'blue', dcs: [0], note: 'Storm the Pratzen Heights' }],
    victory: [{ type: 'elimination' }, { type: 'hold_until', side: 'blue', dcs: [0, 1], turn: 70 }, { type: 'hold_by_turn', side: 'red', dcs: [5, 8], turn: 400 }],
    _geo: g,
  };
};
