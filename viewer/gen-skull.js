'use strict';
// Writes viewer/public/skull.svg (favicon + header emblem) from the same code-drawn art the theme uses.
const fs = require('fs'), path = require('path'), T = require('./public/theme.js');
fs.writeFileSync(path.join(__dirname, 'public/skull.svg'), T.skullSvg('red', { id: 's', w: 120, h: 150, detail: 0 }).replace('role="img" aria-label="Bearded skull"', 'role="img" aria-label="Bearded skull"') + '\n');
console.log('skull.svg written');
