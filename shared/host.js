'use strict';
// Host adapter (Node). The rules core never touches process/fs directly; it asks this module.
// React Native / web bundles resolve host.native.js / host.web.js instead (Metro platform
// extensions), so the same core runs on the phone with no Node APIs.
const fs = require('fs');
const env = (typeof process !== 'undefined' && process.env) || {};
// Optional data override files (ZETA_ZEROS_FILE, WHEEL_FILE, ...). Returns parsed JSON or null.
function readJson(file) { if (!file) return null; try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return null; } }
module.exports = { env, readJson, platform: 'node' };
