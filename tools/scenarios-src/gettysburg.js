'use strict';
// Gettysburg, 1-3 July 1863. red = the Confederate Army of Northern Virginia (attacker, historical loser, the smaller army), blue = the Union Army of the Potomac (defender, historical winner).
const { Geo } = require('../scenario-geo');
module.exports = function build() {
  const g = new Geo({ W: 26, H: 22, hexKm: 2, lon0: -77.55, lat0: 39.99 });
  g.land([[-77.7, 40.1], [-76.8, 40.1], [-76.8, 39.5], [-77.7, 39.5]]);
  g.band('m', [[-77.52, 39.99], [-77.47, 39.9], [-77.43, 39.8], [-77.44, 39.7], [-77.46, 39.62]], 5);         // South Mountain / Catoctin ridge
  g.band('f', [[-77.27, 39.86], [-77.255, 39.83], [-77.25, 39.80], [-77.245, 39.775]], 2.4);                 // McPherson & Seminary Ridges (woods)
  g.band('m', [[-77.2145, 39.8195], [-77.226, 39.8225]], 2.6);                                               // Culp's Hill - Cemetery Hill
  g.band('m', [[-77.233, 39.818], [-77.236, 39.795]], 2.2); g.disc('m', -77.238, 39.789, 2.2);                // Cemetery Ridge - Little & Big Round Top
  g.disc('f', -77.255, 39.80, 2.5); g.disc('f', -77.245, 39.792, 2.0);                                       // Peach Orchard, Wheatfield, Devil's Den
  g.band('f', [[-77.20, 39.86], [-77.19, 39.81], [-77.20, 39.76]], 3);                                       // Rock Creek
  g.disc('f', -77.12, 39.93, 4); g.disc('f', -77.37, 39.72, 4); g.disc('f', -77.0, 39.7, 4);
  g.dc('Cashtown', -77.359, 39.884, 'red', { capital: true });
  g.dc('Heidlersburg', -77.146, 39.949, 'red');
  g.dc('Fairfield Gap', -77.38, 39.79, 'red');
  g.dc('Mummasburg (Ewell)', -77.27, 39.9, 'red');
  g.dc('Gettysburg (crossroads)', -77.232, 39.829, null, { fw: 16 });
  g.dc('McPherson Ridge', -77.262, 39.84, null, { keepTerrain: true });
  g.dc('Cemetery Hill / Culp\'s Hill', -77.22, 39.822, 'blue', { fw: 26, ids: 2, keepTerrain: true });
  g.dc('Little Round Top', -77.236, 39.79, 'blue', { fw: 22, ids: 2, keepTerrain: true });
  g.dc('Taneytown (Meade HQ)', -77.171, 39.657, 'blue', { capital: true });
  g.dc('Emmitsburg', -77.321, 39.704, 'blue');
  g.dc('Littlestown', -77.089, 39.744, 'blue');
  g.dc('Hanover Junction (to Baltimore)', -76.985, 39.807, 'blue');
  g.region('South Mountain', -77.46, 39.78).region('Cashtown road', -77.34, 39.9).region('Gettysburg', -77.23, 39.82).region('Rock Creek', -77.15, 39.88).region('Emmitsburg road', -77.3, 39.72).region('Taneytown road', -77.15, 39.7).region('Hanover road', -77.0, 39.8);
  g.ownPoly('red', [[-77.8, 40.1], [-76.8, 40.1], [-76.8, 39.93], [-77.17, 39.9], [-77.215, 39.845], [-77.25, 39.84], [-77.3, 39.81], [-77.44, 39.8], [-77.8, 39.8]]); g.ownRest('blue');
  // Confederates: A.P. Hill at Cashtown, Ewell coming down from Heidlersburg, Longstreet behind the mountain
  g.line('red', 'inf', 'Heth / Pender (III Corps)', 4, -77.34, 39.88);
  g.line('red', 'inf', 'Early / Rodes (II Corps)', 4, -77.15, 39.94);
  g.line('red', 'inf', 'Longstreet (I Corps)', 3, -77.45, 39.9);
  g.line('red', 'armor', 'Pickett division', 1, -77.47, 39.93);
  g.line('red', 'ifv', 'Jenkins / Imboden cavalry', 1, -77.4, 39.92);
  g.line('red', 'ifv', 'Stuart cavalry (away on the ride east)', 2, -76.9, 39.88);
  g.line('red', 'spg', 'Confederate artillery', 4, -77.33, 39.89);
  // Union
  g.line('blue', 'ifv', 'Buford cavalry', 2, -77.26, 39.84);
  g.line('blue', 'inf', 'I Corps (Reynolds)', 2, -77.28, 39.74);
  g.line('blue', 'armor', 'Iron Brigade', 1, -77.28, 39.76);
  g.line('blue', 'inf', 'XI Corps (Howard)', 2, -77.32, 39.71);
  g.line('blue', 'inf', 'III Corps (Sickles)', 2, -77.30, 39.69);
  g.line('blue', 'inf', 'II Corps (Hancock)', 2, -77.17, 39.66);
  g.line('blue', 'inf', 'XII Corps (Slocum)', 2, -77.09, 39.75);
  g.line('blue', 'inf', 'V Corps (Sykes)', 2, -76.99, 39.8);
  g.line('blue', 'inf', 'VI Corps (Sedgwick)', 2, -76.9, 39.64);
  g.line('blue', 'spg', 'Artillery Reserve (Hunt)', 5, -77.16, 39.65);
  return {
    id: 'gettysburg', name: 'Gettysburg', seed: 1863, turnLimit: 700, reinforce: { red: { perTurn: 5, until: 80 } }, credits: { red: 16, blue: 12 }, weakerSide: 'red', historicalWinner: 'blue',
    map: g.mapJson({ turnDays: 0.03 }), forces: g.forces,
    objectives: [{ type: 'capture', side: 'red', dcs: [6, 7], note: 'Take Cemetery Hill / Culp\'s Hill and Little Round Top' }, { type: 'hold', side: 'blue', dcs: [6, 7], note: 'Hold the high ground' }],
    victory: [{ type: 'elimination' }, { type: 'hold_by_turn', side: 'red', dcs: [6, 7], turn: 400 }, { type: 'hold_until', side: 'blue', dcs: [6, 7], turn: 90 }],
    _geo: g,
  };
};
