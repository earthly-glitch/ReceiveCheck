/* eslint-disable @typescript-eslint/no-require-imports -- Metro loads this config through CommonJS. */
const { getDefaultConfig } = require("expo/metro-config");
const path = require("node:path");
const config = getDefaultConfig(__dirname);
const root = path.resolve(__dirname, "../..");
config.watchFolders = [...new Set([...config.watchFolders, root])];
module.exports = config;
