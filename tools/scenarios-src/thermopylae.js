'use strict';
// Thermopylae, 480 BC. red = Achaemenid Persia (attacker, historical winner), blue = the Greek League (the weaker side).
const { Geo } = require('../scenario-geo');
module.exports = function build() {
  const g = new Geo({ W: 24, H: 30, hexKm: 8, lon0: 21.8, lat0: 39.8 });
  g.land([[21.7, 40], [24.2, 40], [24.2, 37.8], [21.7, 37.8]]);
  // Aegean, Pagasetic / Malian gulfs and the Euboean strait (Euboea itself is off the map)
  g.sea([[22.62, 40.0], [22.85, 39.75], [23.05, 39.6], [23.25, 39.4], [23.12, 39.22], [22.95, 39.12], [22.78, 39.05], [22.6, 38.97], [22.44, 38.88], [22.52, 38.84], [22.7, 38.82],
    [22.9, 38.79], [23.05, 38.74], [23.1, 38.62], [23.35, 38.52], [23.55, 38.42], [23.7, 38.33], [23.85, 38.25], [23.95, 38.1], [24.02, 37.95], [24.3, 37.8], [24.3, 40]]);
  // Gulf of Corinth and the Peloponnese (off the map)
  g.sea([[21.6, 38.45], [22.2, 38.37], [22.7, 38.4], [23.0, 38.33], [23.2, 38.22], [23.35, 38.05], [23.3, 37.88], [23.3, 37.7], [21.6, 37.7]]);
  g.over('m', [[21.7, 39.9], [22.1, 39.9], [22.05, 39.3], [22.0, 38.8], [21.9, 38.5], [21.7, 38.5]]);              // Pindus
  g.over('m', [[22.35, 39.9], [22.7, 39.9], [22.7, 39.7], [22.4, 39.72]]);                                          // Olympus / Ossa
  g.band('m', [[22.2, 39.12], [22.5, 39.1], [22.75, 39.08]], 12);                                                    // Othrys
  g.band('m', [[22.12, 38.92], [22.4, 38.8], [22.68, 38.7], [22.98, 38.6]], 13);                                     // Oeta - Kallidromo
  g.band('f', [[22.12, 38.98], [22.45, 38.86], [22.75, 38.76], [23.05, 38.66]], 25);                                 // forested slopes
  g.disc('m', 22.6, 38.52, 11); g.disc('m', 23.0, 38.3, 10); g.band('m', [[23.2, 38.22], [23.5, 38.18], [23.75, 38.22]], 11); // Parnassus, Helicon, Cithaeron-Parnes
  g.disc('f', 23.05, 39.45, 16);                                                                                     // Pelion
  g.disc('f', 22.3, 38.58, 14);                                                                                      // Phocian hills
  // The Hot Gates themselves: a one-hex coastal strip between the mountain and the gulf
  g.dc('The Hot Gates (Thermopylae)', 22.56, 38.8, 'blue', { fw: 34, ids: 2, capital: true });
  g.dc('Persian camp at Trachis', 22.4, 38.9, 'red', { capital: true });
  g.dc('Larissa (Thessaly base)', 22.42, 39.64, 'red');
  g.dc('Anopaea Path', 22.5, 38.74, 'blue', { fw: 14, keepTerrain: true });
  g.dc('Alpenus (rear of the pass)', 22.72, 38.77, 'blue', { fw: 14 });
  g.dc('Delphi', 22.5, 38.48, null);
  g.dc('Opous', 23.02, 38.68, 'blue');
  g.dc('Thebes', 23.32, 38.33, null);
  g.dc('Athens', 23.73, 37.98, 'blue', { capital: true });
  g.region('Thessaly', 22.4, 39.5).region('Malis', 22.45, 38.9).region('Phocis', 22.35, 38.55).region('Locris', 22.95, 38.68).region('Boeotia', 23.2, 38.4).region('Attica', 23.7, 38.05).region('Pindus', 21.9, 39.0);
  g.ownPoly('red', [[21.7, 40], [24.2, 40], [24.2, 38.95], [22.64, 38.9], [22.6, 38.84], [21.7, 38.84]]);
  g.ownRest('blue');
  // Persians: infantry host, Immortals, cavalry and archers (modern translation: see docs/SCENARIOS.md)
  g.line('red', 'inf', 'Immortals', 4, 22.45, 38.9);
  g.line('red', 'inf', 'Persian levy', 8, 22.4, 39.2);
  g.line('red', 'ifv', 'Persian cavalry', 2, 22.42, 39.3);
  g.line('red', 'mlrs', 'Archer corps', 2, 22.4, 39.05);
  g.line('red', 'drone', 'Persian fleet (Artemisium)', 2, 22.95, 39.3);
  // Greeks
  g.line('blue', 'armor', 'Spartan Hippeis (300)', 1, 22.56, 38.8);
  g.line('blue', 'armor', 'Spartan & Helot hoplites', 1, 22.6, 38.79);
  g.line('blue', 'inf', 'Thespian and Theban hoplites', 2, 22.62, 38.78);
  g.line('blue', 'inf', 'Peloponnesian hoplites', 3, 22.68, 38.77);
  g.line('blue', 'inf', 'Phocian guard (Anopaea path)', 1, 22.5, 38.74);
  g.line('blue', 'inf', 'Locrian levy', 1, 23.02, 38.68);
  g.line('blue', 'drone', 'Athenian fleet (Artemisium)', 1, 23.7, 38.0);
  return {
    id: 'thermopylae', name: 'Thermopylae', seed: 480, turnLimit: 700, reinforce: { red: { perTurn: 10, until: 80 } }, weakerSide: 'blue', historicalWinner: 'red',
    map: g.mapJson({ turnDays: 0.08 }), forces: g.forces,
    objectives: [{ type: 'hold', side: 'blue', dcs: [0], note: 'Hold the Hot Gates' }, { type: 'capture', side: 'red', dcs: [0, 8], note: 'Take the Hot Gates and Athens' }],
    victory: [{ type: 'elimination' }, { type: 'hold_until', side: 'blue', dcs: [0], turn: 90 }, { type: 'hold_by_turn', side: 'red', dcs: [0, 8], turn: 400 }],
    _geo: g,
  };
};
