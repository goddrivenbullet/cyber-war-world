'use strict';
// Normandy landings, 6 June 1944 (D-Day). red = the Allied invasion force (attacker, historical winner), blue = the German 7th Army and Panzer reserves (defender, the weaker side on the day).
const { Geo } = require('../scenario-geo');
module.exports = function build() {
  const g = new Geo({ W: 35, H: 26, hexKm: 4.5, lon0: -1.9, lat0: 49.75 });
  g.land([[-2.1, 49.9], [0.5, 49.9], [0.5, 48.7], [-2.1, 48.7]]);
  g.sea([[-2.1, 50.0], [0.5, 50.0], [0.5, 49.45], [0.23, 49.42], [0.07, 49.36], [-0.1, 49.29], [-0.2, 49.277], [-0.3, 49.285], [-0.42, 49.33], [-0.52, 49.34], [-0.62, 49.34], [-0.75, 49.355], [-0.87, 49.37],
    [-0.99, 49.386], [-1.05, 49.39], [-1.1, 49.38], [-1.17, 49.37], [-1.19, 49.42], [-1.24, 49.5], [-1.27, 49.59], [-1.26, 49.68], [-1.4, 49.7], [-1.62, 49.675], [-1.7, 49.62], [-1.8, 49.45], [-1.75, 49.3], [-1.62, 49.2], [-1.58, 49.05], [-1.62, 48.95], [-1.7, 48.7], [-2.1, 48.7]]);
  g.over('f', [[-1.75, 49.5], [-1.2, 49.5], [-1.15, 49.2], [-0.6, 49.2], [-0.55, 48.7], [-1.75, 48.7]]);          // the bocage: hedgerow country
  g.disc('d', -1.28, 49.33, 9); g.disc('d', -1.32, 49.42, 6);                                                     // flooded Carentan marshes
  g.over('p', [[-0.8, 49.25], [-0.05, 49.25], [-0.05, 48.8], [-0.8, 48.8]]);                                       // Caen plain
  g.disc('m', -0.5, 48.85, 12); g.disc('m', -1.65, 49.62, 6);                                                      // Suisse Normande, Cherbourg heights
  g.disc('f', -0.95, 49.15, 9);                                                                                    // Forest of Cerisy
  g.disc('u', -0.87, 49.355, 2.6); g.disc('u', -0.575, 49.335, 2.6); g.disc('u', -0.28, 49.282, 2.6); g.disc('u', -0.99, 49.385, 2.6); // Atlantic Wall strongpoints
  // beaches
  g.dc('Utah Beach', -1.176, 49.418, 'red', { fw: 14, keepTerrain: true });
  g.dc('Omaha Beach', -0.869, 49.369, 'red', { fw: 12, keepTerrain: true });
  g.dc('Gold Beach (Arromanches)', -0.6, 49.34, 'red', { fw: 14, keepTerrain: true });
  g.dc('Juno Beach (Courseulles)', -0.456, 49.334, 'red', { fw: 14, keepTerrain: true });
  g.dc('Sword Beach (Ouistreham)', -0.267, 49.283, 'red', { fw: 14, keepTerrain: true });
  g.dc('Sainte-Mere-Eglise (82nd Airborne)', -1.318, 49.409, 'red', { fw: 10 });
  g.dc('Pegasus Bridge (6th Airborne)', -0.274, 49.242, 'red', { fw: 10 });
  g.dc('Bayeux', -0.703, 49.279, 'blue');
  g.dc('Carentan', -1.25, 49.3, 'blue', { fw: 18 });
  g.dc('Caen', -0.364, 49.181, 'blue', { capital: true, fw: 24, ids: 2 });
  g.dc('Saint-Lo', -1.083, 49.117, 'blue', { fw: 18 });
  g.dc('Cherbourg', -1.625, 49.639, 'blue', { fw: 22 });
  g.dc('Falaise', -0.197, 48.897, 'blue');
  g.dc('Lisieux', 0.233, 49.15, 'blue');
  g.dc('Coutances', -1.433, 49.05, 'blue');
  g.region('Cotentin', -1.4, 49.45).region('Carentan marshes', -1.25, 49.3).region('Bessin', -0.85, 49.25).region('Caen plain', -0.4, 49.15).region('Bocage', -1.0, 48.95).region('Pays d\'Auge', 0.1, 49.2).region('Suisse Normande', -0.4, 48.85);
  g.ownPoly('red', [[-1.35, 49.47], [-1.1, 49.43], [-1.08, 49.36], [-1.3, 49.37]]);
  g.ownPoly('red', [[-1.02, 49.41], [-0.2, 49.31], [-0.2, 49.26], [-1.02, 49.34]]);
  g.ownPoly('red', [[-0.32, 49.28], [-0.2, 49.28], [-0.2, 49.22], [-0.32, 49.22]]);
  for (const [lo, la, r] of [[-1.62, 49.64, 14], [-1.25, 49.3, 12], [-1.083, 49.117, 14], [-0.87, 49.3, 10], [-0.6, 49.28, 10], [-0.364, 49.18, 16], [-0.45, 49.27, 6], [-0.197, 48.9, 12], [0.233, 49.15, 16], [-1.43, 49.05, 12], [-0.15, 48.9, 12], [-1.2, 49.36, 4]]) g.ownDisc('blue', lo, la, r);
  g.ownPoly('red', [[-1.35, 49.47], [-1.1, 49.43], [-1.08, 49.36], [-1.3, 49.37]]); g.ownPoly('red', [[-1.02, 49.41], [-0.2, 49.31], [-0.2, 49.26], [-1.02, 49.34]]);
  // Allies: five beach divisions, three airborne drops, armour, naval guns, air power
  g.line('red', 'inf', '4th Infantry Division (Utah)', 2, -1.17, 49.41);
  g.line('red', 'inf', '1st / 29th Infantry Divisions (Omaha)', 2, -0.87, 49.365);
  g.line('red', 'inf', '50th Division (Gold)', 2, -0.6, 49.335);
  g.line('red', 'inf', '3rd Canadian Division (Juno)', 2, -0.46, 49.33);
  g.line('red', 'inf', '3rd British Division (Sword)', 2, -0.27, 49.28);
  g.line('red', 'armor', 'Amphibious DD tanks (Omaha)', 1, -0.88, 49.36);
  g.line('red', 'armor', '8th Armoured Brigade (Gold)', 1, -0.59, 49.335);
  g.line('red', 'armor', '2nd Canadian Armoured Brigade (Juno)', 1, -0.45, 49.33);
  g.line('red', 'armor', '27th Armoured Brigade (Sword)', 1, -0.26, 49.28);
  g.line('red', 'inf', '82nd / 101st Airborne', 2, -1.32, 49.41);
  g.line('red', 'inf', '6th Airborne', 1, -0.27, 49.24);
  g.line('red', 'spg', 'Naval gunfire support', 4, -0.7, 49.345);
  g.line('red', 'drone', 'Allied tactical air forces', 4, -0.5, 49.33);
  // Germans
  g.line('blue', 'inf', '709th Static Division (Utah)', 1, -1.2, 49.39);
  g.line('blue', 'inf', '352nd Infantry Division (Omaha)', 2, -0.87, 49.34);
  g.line('blue', 'inf', '716th Static Division (Gold-Juno-Sword)', 2, -0.45, 49.3);
  g.line('blue', 'inf', '91st Luftlande Division', 1, -1.35, 49.32);
  g.line('blue', 'armor', '21st Panzer Division (Caen)', 2, -0.37, 49.16);
  g.line('blue', 'armor', '12th SS Panzer Division', 1, 0.2, 49.15);
  g.line('blue', 'armor', 'Panzer Lehr Division', 1, -0.15, 48.9);
  g.line('blue', 'ifv', '17th SS Panzergrenadier Division', 1, -1.05, 49.12);
  g.line('blue', 'spg', 'Atlantic Wall coastal batteries', 3, -0.99, 49.37);
  g.line('blue', 'drone', 'Luftwaffe fighter wing', 1, -0.3, 49.12);
  return {
    id: 'normandy', name: 'Normandy landings (D-Day)', seed: 1944, turnLimit: 700, reinforce: { red: { perTurn: 9.5, until: 40 } }, credits: { red: 20, blue: 20 }, weakerSide: 'blue', historicalWinner: 'red',
    map: g.mapJson({ turnDays: 0.045 }), forces: g.forces,
    objectives: [{ type: 'capture', side: 'red', dcs: [0, 1, 2, 3, 4, 7, 8, 9], note: 'Hold all five beaches and link up through Bayeux, Carentan and Caen' }, { type: 'hold', side: 'blue', dcs: [8, 9], note: 'Hold Carentan and Caen' }],
    victory: [{ type: 'elimination' }, { type: 'hold_by_turn', side: 'red', dcs: [0, 1, 2, 3, 4, 7, 8, 9], turn: 400 }, { type: 'hold_until', side: 'blue', dcs: [8, 9], turn: 60 }],
    _geo: g,
  };
};
