#!/usr/bin/env node
'use strict';
// Unpack a backup into a NEW folder. It never writes over existing data.
//   node ops/restore.js <backup.tar.gz> <new data folder>
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const fail = (msg) => { console.error('RESTORE FAILED: ' + msg); process.exit(1); };
const [archive, dest] = process.argv.slice(2).map((p) => path.resolve(p));
if (!archive || !dest) fail('usage: node ops/restore.js <backup.tar.gz> <new data folder>');
if (!fs.existsSync(archive)) fail(`${archive} does not exist`);
if (fs.existsSync(dest) && fs.readdirSync(dest).length) fail(`${dest} is not empty. Give a new folder; nothing was changed.`);
fs.mkdirSync(dest, { recursive: true, mode: 0o700 });
const r = spawnSync('tar', ['-xzf', archive, '-C', dest], { encoding: 'utf8' });
if (r.status !== 0) fail(`tar: ${String(r.stderr || r.error).trim().slice(0, 300)}`);
const n = {};
for (const name of ['chats.json', 'projects.json', 'settings.json']) {
  const f = path.join(dest, name);
  if (!fs.existsSync(f)) continue;
  try { n[name] = Object.keys(JSON.parse(fs.readFileSync(f, 'utf8'))).length; } catch { fail(`${name} in this backup is damaged; try an older one`); }
}
if (n['settings.json'] === undefined) fail('this is not a Lumen backup (no settings.json)');
console.log(`Restored ${n['chats.json'] || 0} chats and ${n['projects.json'] || 0} projects into ${dest}
Look at it on another port first:
  PORT=3101 LUMEN_DATA="${path.join(dest, 'chats.json')}" node server.js`);
