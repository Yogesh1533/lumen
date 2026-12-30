#!/usr/bin/env node
'use strict';
// A dated copy of the whole data folder, checked after it is written.
//   LUMEN_DATA=/path/to/data/chats.json node ops/backup.js <backup folder>
// It is safe while Lumen runs (every data file is replaced in one step). The secret store
// file and its key stay out: a copy of the backup must not carry your API keys. Old
// backups are never deleted.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const fail = (msg) => { console.error(`${new Date().toISOString()} BACKUP FAILED: ${msg}`); process.exit(1); };
const dataDir = path.resolve(path.dirname(process.env.LUMEN_DATA || path.join(__dirname, '..', 'data', 'chats.json')));
const target = process.argv[2] && path.resolve(process.argv[2]);
if (!target) fail('give the backup folder: node ops/backup.js <backup folder>');
if ((target + path.sep).startsWith(dataDir + path.sep)) fail('the backup folder must not be inside the data folder');
if (!fs.existsSync(path.join(dataDir, 'settings.json'))) fail(`there is no Lumen data in ${dataDir} (set LUMEN_DATA)`);

const tar = (args) => spawnSync('tar', args, { encoding: 'utf8', maxBuffer: 2 ** 30 });
const d = new Date(), p2 = (n) => String(n).padStart(2, '0');
const stamp = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}_lumen-data_${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
fs.mkdirSync(target, { recursive: true, mode: 0o700 });
const out = path.join(target, stamp + '.tar.gz'), partial = out + '.partial';
if (fs.existsSync(out)) fail(`${out} exists already`);
fs.closeSync(fs.openSync(partial, 'w', 0o600));   // chats are private: only you can read the file
const pack = () => tar(['-czf', partial, '--exclude=./.lock', '--exclude=./.key', '--exclude=./secrets.enc', '--exclude=./*.tmp', '-C', dataDir, '.']);
// tar complains when Lumen saves at that very moment: try again.
let made = pack();
for (let i = 0; i < 3 && made.status !== 0; i++) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000); made = pack(); }
if (made.status !== 0) fail(`tar: ${String(made.stderr || made.error).trim().slice(0, 300)}`);
// The proof is in the archive, not in the folder: read the data back out of it.
const counts = {};
for (const name of ['chats.json', 'projects.json', 'settings.json']) {
  if (!fs.existsSync(path.join(dataDir, name))) continue;
  const r = tar(['-xzOf', partial, './' + name]);
  try { counts[name] = Object.keys(JSON.parse(r.stdout)).length; } catch { fail(`${name} is damaged. The archive was kept as ${partial}; older backups are untouched.`); }
}
fs.renameSync(partial, out);
console.log(`${new Date().toISOString()} backup ok: ${out} (${(fs.statSync(out).size / 1e6).toFixed(1)} MB, ${counts['chats.json'] || 0} chats, ${counts['projects.json'] || 0} projects)`);
