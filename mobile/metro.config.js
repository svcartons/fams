const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
// The blink and turn rules are the web kiosk's own files, not a copy
config.watchFolders = [path.resolve(__dirname, '../frontend/src/modules/kiosk')];

module.exports = config;
