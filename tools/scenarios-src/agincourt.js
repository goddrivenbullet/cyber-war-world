'use strict';
// Agincourt campaign, 25 October 1415. red = the French host blocking the road (attacker, historical loser, ~2-3x more numerous), blue = Henry V's English army marching for Calais (defender, historical winner, the weaker side).
const { Geo } = require('../scenario-geo');
module.exports = function build() {
  const g = new Geo({ W: 18, H: 22, hexKm: 5, lon0: 1.5, lat0: 50.98 });
  g.land([[1.3, 51.2], [2.9, 51.2], [2.9, 50.0], [1.3, 50.0]]);
  g.sea([[1.3, 51.2], [1.82, 51.2], [1.72, 51.0], [1.62, 50.85], [1.58, 50.72], [1.58, 50.55], [1.55, 50.4], [1.55, 50.25], [1.62, 50.15], [1.5, 50.05], [1.3, 50.0]]);   // the Channel coast, Boulogne to the Somme bay
  g.over('f', [[2.05, 50.5], [2.25, 50.5], [2.25, 50.42], [2.05, 50.42]]);                    // the woods of Azincourt and Tramecourt flanking the narrow field
  g.over('d', [[2.08, 50.47], [2.2, 50.47], [2.2, 50.42], [2.08, 50.42]]);                    // newly ploughed, rain-soaked ground
  g.disc('f', 2.0, 50.37, 9);                                                                   // Forest of Hesdin
  g.band('m', [[1.7, 50.55], [2.0, 50.6], [2.3, 50.62], [2.6, 50.55]], 7);                     // Artois hills
  g.dc('Maisoncelle (English camp)', 2.144, 50.443, 'blue', { capital: true, fw: 18, ids: 2 });
  g.dc('Blangy ford (Ternoise)', 2.17, 50.395, 'blue');
  g.dc('Azincourt (French camp)', 2.133, 50.49, 'red', { capital: true, fw: 18, ids: 2 });
  g.dc('Hesdin', 2.038, 50.374, 'red');
  g.dc('Saint-Pol (Constable d\'Albret)', 2.335, 50.38, 'red');
  g.dc('Calais', 1.856, 50.948, null, { fw: 24, ids: 2 });
  g.region('Ternoise valley', 2.17, 50.4).region('Azincourt', 2.14, 50.47).region('Boulonnais', 1.8, 50.72).region('Calaisis', 1.95, 50.9).region('Artois', 2.5, 50.6).region('Somme', 1.9, 50.2);
  g.ownPoly('blue', [[2.0, 50.46], [2.3, 50.46], [2.3, 50.3], [2.0, 50.3]]); g.ownRest('red');
  // English: dismounted men-at-arms behind stakes, the longbow archers on both wings
  g.line('blue', 'armor', 'English men-at-arms (dismounted)', 3, 2.144, 50.45);
  g.line('blue', 'ifv', 'Longbow archers (wings)', 7, 2.14, 50.43);
  g.line('blue', 'inf', 'English retinues and baggage guard', 1, 2.15, 50.41);
  // French
  g.line('red', 'armor', 'French men-at-arms (vanguard and second line)', 4, 2.133, 50.49);
  g.line('red', 'inf', 'Crossbowmen and levies', 3, 2.13, 50.52);
  g.line('red', 'ifv', 'Mounted wings (Clignet, Vendome)', 2, 2.18, 50.5);
  g.line('red', 'spg', 'French artillery and bombards', 1, 2.1, 50.5);
  return {
    id: 'agincourt', name: 'Agincourt', seed: 1415, turnLimit: 700, reinforce: { blue: { perTurn: 3, until: 30 } }, weakerSide: 'blue', historicalWinner: 'blue',
    map: g.mapJson({ turnDays: 0.06 }), forces: g.forces,
    objectives: [{ type: 'capture', side: 'blue', dcs: [5], note: 'Break through to Calais' }, { type: 'capture', side: 'red', dcs: [0], note: 'Storm the English camp' }],
    victory: [{ type: 'elimination' }, { type: 'hold_by_turn', side: 'blue', dcs: [5], turn: 400 }, { type: 'hold_by_turn', side: 'red', dcs: [0, 1], turn: 400 }, { type: 'hold_until', side: 'blue', dcs: [0], turn: 25 }],
    _geo: g,
  };
};
