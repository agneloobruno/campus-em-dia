'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'www', 'index.html'), 'utf8');
const javascript = fs.readFileSync(path.join(root, 'www', 'js', 'index.js'), 'utf8');
const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const config = fs.readFileSync(path.join(root, 'config.xml'), 'utf8');

// Parsing with Function catches JavaScript syntax errors without executing DOM code.
assert.doesNotThrow(() => new Function(javascript));

['page-home', 'page-new', 'page-local', 'page-community', 'settingsModal'].forEach((id) => {
  assert.match(html, new RegExp(`id=["']${id}["']`), `Tela/área ausente: ${id}`);
});

['campusMap', 'mapIncidentList', 'ufmt-horizontal.png', 'vendor/leaflet/leaflet.js'].forEach((resource) => {
  assert.match(html, new RegExp(resource.replace(/[.]/g, '\\.') ), `Recurso visual ausente: ${resource}`);
});

const expectedPlugins = [
  'cordova-sqlite-storage',
  'cordova-plugin-camera',
  'cordova-plugin-geolocation',
  'cordova-plugin-network-information',
  'cordova-plugin-device'
];

expectedPlugins.forEach((plugin) => {
  assert.ok(packageJson.cordova.plugins[plugin], `Plugin não registrado: ${plugin}`);
});

assert.match(config, /firestore\.googleapis\.com/);
assert.match(config, /tile\.openstreetmap\.org/);
assert.match(javascript, /CREATE TABLE IF NOT EXISTS incidents/);
assert.match(javascript, /method:\s*'POST'/);
assert.match(javascript, /navigator\.camera\.getPicture/);
assert.match(javascript, /navigator\.geolocation\.getCurrentPosition/);
assert.match(javascript, /L\.map\('campusMap'/);
assert.match(javascript, /state\.remoteIncidents\.filter/);
assert.match(javascript, /accounts:signUp/);
assert.match(javascript, /accounts:signInWithPassword/);
assert.match(javascript, /\(sou\|ic\)\\\.ufmt\\\.br/);
assert.match(javascript, /state\.db\.executeSql\(statement, params, \(result\)/);
assert.doesNotMatch(javascript, /\(_, result\) => resolve\(result\)/);

console.log('Validação concluída: telas, plugins, SQLite e integração remota presentes.');
