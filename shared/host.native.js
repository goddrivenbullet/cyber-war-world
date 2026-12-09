'use strict';
// Host adapter for React Native / web bundles: no environment overrides and no file system.
// The rules use their built-in defaults and the bundled data/*.json, exactly like a default Node run.
module.exports = { env: {}, readJson: () => null, platform: 'native' };
