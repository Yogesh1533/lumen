'use strict';
// The data files on the disk: reading them without ever mistaking a damaged file for an
// empty one, writing them without losing what is still waiting, and one server per folder.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

// The content of a JSON file, or `fallback` when the file does not exist yet. Anything
// else (a damaged file, no permission) throws: starting empty would let the next save
// replace the user's data.
function readJson(file, fallback) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return fallback;
    throw new Error(`Cannot read ${file}: ${e.message}`);
  }
  let v = null;
  try { v = JSON.parse(raw); } catch { /* reported below, without quoting the content */ }
  if (!v || typeof v !== 'object' || Array.isArray(v)) {
    throw new Error(`${file} is damaged. Lumen did not start and did not change it. Restore a backup (see ops/README.md), or move that file away to start without it.`);
  }
  return v;
}

const DELAY = 10;      // saves this close together become one write; short, because the page waits for it
const RETRY = 5000;    // a failed write is tried again
class Writer {
  constructor() {
    this.pending = new Map();   // file -> { obj, waiters, timer }
    this.errors = new Map();    // file -> why its last write failed
  }
  // Save `obj` (or what the function `obj` returns) soon. Resolves with null when it is
  // on the disk, or with the reason when it is not. It never rejects.
  save(file, obj) {
    return new Promise((resolve) => {
      let p = this.pending.get(file);
      if (!p) { p = { waiters: [], timer: null }; this.pending.set(file, p); }
      p.obj = obj;
      p.waiters.push(resolve);
      if (p.timer && p.retry) { clearTimeout(p.timer); p.timer = null; p.retry = false; }
      if (!p.timer) p.timer = setTimeout(() => this.writeNow(file), DELAY);
    });
  }
  writeNow(file) {
    const p = this.pending.get(file);
    if (!p) return;
    clearTimeout(p.timer);
    p.timer = null;
    let error = null;
    try {
      const data = JSON.stringify(typeof p.obj === 'function' ? p.obj() : p.obj);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = file + '.tmp';
      const fd = fs.openSync(tmp, 'w');
      try { fs.writeFileSync(fd, data); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      fs.renameSync(tmp, file);
    } catch (e) { error = String(e.message || e); }
    if (error) {
      if (this.errors.get(file) !== error) console.error(`Not saved: ${path.basename(file)}: ${error}`);
      this.errors.set(file, error);
      p.retry = true;
      p.timer = setTimeout(() => this.writeNow(file), RETRY);
      p.timer.unref();
    } else {
      if (this.errors.delete(file)) console.log(`Saved again: ${path.basename(file)}`);
      this.pending.delete(file);
    }
    for (const done of p.waiters.splice(0)) done(error);
  }
  // Everything that still waits is written now (the server stops).
  flush() { for (const file of [...this.pending.keys()]) this.writeNow(file); }
  // Why something is not on the disk, or '' when everything is.
  error() { return [...this.errors.values()][0] || ''; }
}

// ---- one server per data folder ---------------------------------------------------
// When a process started. A pid alone is not enough: after a crash or a reboot another
// program can have it, and Lumen would refuse to start for no reason.
function startedAt(pid) {
  const r = spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', timeout: 3000, env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' } });
  return r.status === 0 ? String(r.stdout).trim() : '';
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const near = (a, b) => a === b || Math.abs(Date.parse(a) - Date.parse(b)) <= 2000;
function lock(dir) {
  const file = path.join(dir, '.lock');
  fs.mkdirSync(dir, { recursive: true });
  const mine = JSON.stringify({ pid: process.pid, started: startedAt(process.pid) });
  for (let i = 0; i < 2; i++) {
    try { fs.writeFileSync(file, mine, { flag: 'wx' }); break; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let old = null;
      try { old = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* a crash cut it short */ }
      const running = old && Number.isInteger(old.pid) && old.pid !== process.pid && alive(old.pid);
      const now = running ? startedAt(old.pid) : '';
      if (i > 0 || (running && (!old.started || !now || near(old.started, now)))) {
        throw new Error(`Another Lumen (process ${old ? old.pid : 'unknown'}) already uses ${dir}. Two servers would overwrite each other's chats. Stop that one first.`);
      }
      fs.rmSync(file, { force: true });
    }
  }
  return () => { try { if (fs.readFileSync(file, 'utf8') === mine) fs.unlinkSync(file); } catch { /* gone */ } };
}

module.exports = { readJson, Writer, lock };
