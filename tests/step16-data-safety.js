// Step 16 — the data and the approvals are safe: a damaged file never starts empty, what
// was answered is on the disk, text survives any size, one server per data folder, a
// store that cannot be read forgets no key, backups can be restored, files with secrets
// stay closed, an artifact has no network, nobody frames Lumen, and the approval card can
// be read in both themes. No model is needed: the answers are scripted in the page.
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const { launch, sleep } = require('./lib/cdplib');
const webtools = require('../webtools');
const ws = require('../workspace');
const artifacts = require('../artifacts');

const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(process.env.LUMEN_TEST_TMP || os.tmpdir(), 'lumen-safe-'));
let failures = 0;
const ok = (label, cond, extra = '') => { if (!cond) failures++; console.log((cond ? 'PASS ' : 'FAIL ') + label + (extra !== '' ? '  -> ' + String(extra).slice(0, 300) : '')); };
const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const dirs = (n) => { const d = path.join(TMP, n); fs.mkdirSync(d, { recursive: true }); return d; };
const procs = [];
process.on('exit', () => { for (const p of procs) { try { p.kill('SIGKILL'); } catch { /* gone */ } } });

// Starts a server; `up` is false when it ended instead.
async function start(dir, env = {}) {
  const port = await freePort();
  const p = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: { ...process.env, PORT: String(port), LUMEN_SECRETS: 'file', LUMEN_DATA: path.join(dir, 'chats.json'), ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  procs.push(p);
  const s = { p, port, url: `http://localhost:${port}`, log: '', up: false, code: undefined };
  p.stdout.on('data', (d) => { s.log += d; }); p.stderr.on('data', (d) => { s.log += d; });
  s.ended = new Promise((r) => p.on('exit', (c, sig) => { s.code = c === null ? sig : c; r(); }));
  for (let i = 0; i < 80 && s.code === undefined; i++) { try { if ((await fetch(s.url + '/api/config')).ok) { s.up = true; break; } } catch { /* not yet */ } await sleep(100); }
  s.call = async (method, u, body) => {
    const r = await fetch(s.url + '/api' + u, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, json: await r.json().catch(() => null), headers: r.headers };
  };
  s.stop = async (sig = 'SIGTERM') => { p.kill(sig); await s.ended; };
  return s;
}

async function dataTests() {
  // ---- a damaged file --------------------------------------------------------------
  for (const [name, bad] of [['chats.json', '{"a":{"id":"a","title":"precious","mess'], ['settings.json', '{"memories":[{"text":"precious"'], ['projects.json', ''], ['chats.json', 'null']]) {
    const d = dirs(`damaged-${name}-${bad.length}`);
    fs.writeFileSync(path.join(d, name), bad);
    const s = await start(d);
    ok(`a damaged ${name} (${bad.length} bytes) stops the start and is named`, !s.up && s.code === 1 && s.log.includes(name), s.log);
    ok('… it is not changed and its content is not in the log', fs.readFileSync(path.join(d, name), 'utf8') === bad && !s.log.includes('precious'));
    if (s.up) await s.stop();
  }
  // ---- what was answered is on the disk ----------------------------------------------
  {
    const d = dirs('disk'), file = path.join(d, 'chats.json');
    let s = await start(d);
    ok('an empty folder starts as before', s.up, s.log);
    const c = (await s.call('POST', '/chats', { title: 'one', messages: [{ role: 'user', content: 'x' }] })).json;
    ok('a new chat is on the disk when the answer comes', fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes(c.id));
    await s.call('PUT', '/settings', { defaultModel: 'JUST-BEFORE-THE-STOP' });
    await s.stop();
    ok('a normal stop ends with 0', s.code === 0, s.code);
    ok('a setting changed just before the stop is kept', fs.readFileSync(path.join(d, 'settings.json'), 'utf8').includes('JUST-BEFORE-THE-STOP'));

    // ---- text of any size -----------------------------------------------------------
    s = await start(d);
    const text = 'नमस्ते दुनिया — café 😀 '.repeat(12000);
    let cur = text;
    for (let i = 0; i < 5; i++) { await s.call('PUT', '/chats/' + c.id, { messages: [{ role: 'user', content: cur }] }); cur = (await s.call('GET', '/chats/' + c.id)).json.messages[0].content; }
    ok('600 KB of mixed text is the same after five saves', cur === text, (cur.match(/\uFFFD/g) || []).length + ' damaged characters');

    // ---- one server per folder --------------------------------------------------------
    const s2 = await start(d);
    ok('a second server on the same folder does not start', !s2.up && s2.code === 1 && /already uses/.test(s2.log), s2.log);
    await s.stop('SIGKILL');
    ok('(a crash leaves the lock behind)', fs.existsSync(path.join(d, '.lock')));
    s = await start(d);
    ok('a lock left by a crash does not stop the next start', s.up, s.log);
    await s.stop();
    ok('a normal stop removes the lock', !fs.existsSync(path.join(d, '.lock')));
    fs.writeFileSync(path.join(d, '.lock'), JSON.stringify({ pid: process.pid, started: 'Mon Jan  1 00:00:00 2001' }));
    s = await start(d);
    ok('a lock whose process number now belongs to another program does not stop it', s.up, s.log);
    await s.stop();
  }
  // ---- a write that fails ----------------------------------------------------------------
  {
    const d = dirs('full'), block = path.join(d, 'chats.json.tmp');
    const s = await start(d);
    fs.mkdirSync(block);   // the file cannot be written while a folder has its name
    const r = await s.call('POST', '/chats', { title: 'lost?', messages: [] });
    ok('a chat that is not written is not answered with 200', r.status === 507 && /Not saved/.test(r.json.error), r.status);
    ok('the server lives on', (await s.call('GET', '/config')).status === 200 && s.code === undefined, s.log);
    ok('every answer says so until it works', !!(await s.call('GET', '/chats')).headers.get('x-lumen-unsaved'));
    fs.rmdirSync(block);
    const r2 = await s.call('POST', '/chats', { title: 'kept', messages: [] });
    ok('it works again after the cause is gone', r2.status === 200 && !(await s.call('GET', '/chats')).headers.get('x-lumen-unsaved') && fs.readFileSync(path.join(d, 'chats.json'), 'utf8').includes('kept'));
    ok('the refused chat is not there twice', (await s.call('GET', '/chats')).json.length === 1);
    await s.stop();
  }
  // ---- the secret store cannot be read once --------------------------------------------------
  {
    const d = dirs('keys'), enc = path.join(d, 'secrets.enc');
    let s = await start(d);
    await s.call('POST', '/providers', { name: 'Fake', baseUrl: 'https://example.com/v1', apiKey: 'dummy-key-for-the-test', models: ['m'] });
    await s.stop();
    const has = async () => (await s.call('GET', '/providers')).json.providers[0].hasKey;
    fs.renameSync(enc, enc + '.away');
    s = await start(d);
    ok('without the store the key is missing and Lumen says so', !(await has()) && (await s.call('GET', '/settings')).json.secretStore.missing.length === 1);
    await s.call('PUT', '/settings', { memoryEnabled: false });
    await s.stop();
    fs.renameSync(enc + '.away', enc);
    s = await start(d);
    ok('the key works again when the store is back', await has());
    await s.stop();
    const good = fs.readFileSync(enc);
    fs.writeFileSync(enc, 'x'.repeat(60));
    s = await start(d);
    ok('a damaged store does not stop the start', s.up && !(await has()), s.log);
    if (s.up) await s.stop();
    ok('… and it is not replaced', fs.readFileSync(enc, 'utf8') === 'x'.repeat(60));
    fs.writeFileSync(enc, good);
    const key = path.join(d, '.key'), k = fs.readFileSync(key);
    fs.renameSync(key, key + '.away');
    s = await start(d); await s.stop();
    ok('a missing key file is not replaced by a new key', !fs.existsSync(key));
    fs.renameSync(key + '.away', key);
    s = await start(d);
    ok('the key is still there after all that', k.length === 32 && await has());
    await s.call('PUT', '/providers/pv-fake', { clearKey: true });
    await s.stop(); s = await start(d);
    ok('a key the user removes stays removed', !(await has()));
    await s.stop();
  }
  // ---- backup and restore -----------------------------------------------------------------------
  {
    const d = dirs('live'), b = path.join(TMP, 'backups'), back = path.join(TMP, 'restored');
    const env = { ...process.env, LUMEN_DATA: path.join(d, 'chats.json') };
    const run = (script, ...a) => spawnSync(process.execPath, [path.join(ROOT, 'ops', script), ...a], { env, encoding: 'utf8' });
    let s = await start(d);
    await s.call('POST', '/chats', { title: 'BACKED-UP 😀', messages: [{ role: 'user', content: 'hello' }] });
    await s.call('POST', '/projects', { name: 'P' });
    await s.call('POST', '/memories', { text: 'M' });
    await s.call('POST', '/providers', { name: 'Fake', baseUrl: 'https://example.com/v1', apiKey: 'dummy-key-for-the-test', models: ['m'] });
    await sleep(400);
    const r = run('backup.js', b);
    const files = fs.existsSync(b) ? fs.readdirSync(b) : [];
    ok('a backup of a running Lumen works', r.status === 0 && files.length === 1 && /^\d{4}-\d\d-\d\d_lumen-data_\d{6}\.tar\.gz$/.test(files[0]), r.stdout + r.stderr);
    await s.stop();
    const archive = path.join(b, files[0]);
    ok('only the user can read it', (fs.statSync(archive).mode & 0o077) === 0);
    const r2 = run('restore.js', archive, back);
    ok('it can be restored into a new folder', r2.status === 0, r2.stdout + r2.stderr);
    ok('the files are the same', ['chats.json', 'projects.json', 'settings.json', 'skills/explain/SKILL.md'].every((f) => fs.readFileSync(path.join(d, f)).equals(fs.readFileSync(path.join(back, f)))));
    ok('the secret store and the lock are not in it', !['.key', 'secrets.enc', '.lock'].some((f) => fs.existsSync(path.join(back, f))));
    ok('a restore refuses a folder that has files', run('restore.js', archive, d).status === 1);
    s = await start(back);
    ok('Lumen starts on the restored folder', s.up && (await s.call('GET', '/chats')).json[0].title === 'BACKED-UP 😀' && (await s.call('GET', '/projects')).json.length === 1 && (await s.call('GET', '/settings')).json.memories.length === 1, s.log);
    await s.stop();
    fs.writeFileSync(path.join(d, 'chats.json'), '{"cut');
    ok('a backup of damaged data fails loudly and keeps the good one', run('backup.js', b).status === 1 && fs.existsSync(archive));
  }
  // ---- Ollama that hangs ----------------------------------------------------------------------------
  {
    const hang = http.createServer(() => {}).listen(0, '127.0.0.1');
    await new Promise((r) => hang.once('listening', r));
    const s = await start(dirs('hang'), { OLLAMA_BASE_URL: `http://127.0.0.1:${hang.address().port}` });
    const t = Date.now(), r = await s.call('GET', '/models');
    ok('an Ollama that hangs gives an error, not a page that waits', r.status === 502 && Date.now() - t < 9000, `${r.status} after ${Date.now() - t} ms`);
    await s.stop(); hang.closeAllConnections(); hang.close();
  }
}

async function accessTests() {
  // ---- private addresses ---------------------------------------------------------------------------
  const priv = ['127.0.0.1', '::1', '::', '::ffff:7f00:1', '::ffff:127.0.0.1', '::ffff:c0a8:101', '::ffff:6440:5', '64:ff9b::a00:1', '2002:7f00:1::', 'fe80::1', 'fd12::1', '100.64.0.5'];
  ok('private addresses are seen in every spelling', priv.every((i) => webtools.isPrivateIp(i)), priv.filter((i) => !webtools.isPrivateIp(i)));
  const pub = ['8.8.8.8', '2606:4700:4700::1111', '::ffff:808:808', '64:ff9b::808:808'];
  ok('public addresses are not', !pub.some((i) => webtools.isPrivateIp(i)), pub.filter((i) => webtools.isPrivateIp(i)));
  const blocked = await webtools.call('fetch_page', { url: 'http://[::ffff:127.0.0.1]:9/' }, {});
  ok('fetch_page refuses a mapped loopback address before it connects', blocked.isError && /private or local/.test(blocked.text), blocked.text);

  // ---- files with secrets --------------------------------------------------------------------------------
  const secret = ['.env', 'app/.env.local', 'prod.env', 'server.pem', 'id_ed25519', '.aws/config', 'secrets.json', 'client_secret_12.json', '.npmrc', '/Users/x/.secrets/anything'];
  ok('files with secrets are recognised', secret.every(ws.isSecretPath), secret.filter((p) => !ws.isSecretPath(p)));
  const plain = ['.env.example', 'id_rsa.pub', 'src/secrets.js', 'tokens.css', 'environment.ts', 'package.json', 'docs/api-keys.md'];
  ok('ordinary files are not', !plain.some(ws.isSecretPath), plain.filter(ws.isSecretPath));
  const proj = fs.realpathSync(dirs('project'));
  const DUMMY = 'NOT-A-REAL-SECRET-VALUE';
  fs.writeFileSync(path.join(proj, '.env'), `A=${DUMMY}\n`);
  fs.writeFileSync(path.join(proj, 'readme.txt'), 'NOT-A-REAL readme\n');
  fs.symlinkSync('.env', path.join(proj, 'notes.txt'));
  const w = new ws.Workspace({ dataDir: dirs('wsdata'), getConfig: () => ({ folder: proj, mode: 'auto-edit' }) });
  const tool = (t, a) => w.call(t, a, { session: 's1' });
  for (const [t, a] of [['fs_read', { path: '.env' }], ['fs_read', { path: 'notes.txt' }], ['fs_write', { path: '.env', content: 'x' }], ['fs_edit', { path: '.env', old_string: 'A', new_string: 'B' }], ['fs_search', { query: 'NOT-A-REAL', path: '.env' }]]) {
    const r = await tool(t, a);
    ok(`${t} refuses ${a.path}`, r.isError && /secrets/.test(r.text) && !r.text.includes(DUMMY), r.text);
  }
  const s = await tool('fs_search', { query: 'NOT-A-REAL' });
  ok('a search skips it and still finds the rest', s.text.includes('readme.txt') && !s.text.includes(DUMMY), s.text);
  ok('the file is untouched', fs.readFileSync(path.join(proj, '.env'), 'utf8') === `A=${DUMMY}\n`);
  const env = ws.scrubEnv({ PATH: '/bin', PWD: '/x', DATABASE_URL: 'x', SENTRY_DSN: 'x', REDIS_URL: 'redis://u:p@h/0', HOMEPAGE: 'https://example.com/a@b' });
  ok('a command does not get database addresses or passwords in URLs', env.PATH && env.PWD && env.HOMEPAGE && !env.DATABASE_URL && !env.SENTRY_DSN && !env.REDIS_URL, Object.keys(env));
}

async function pageTests() {
  const d = dirs('page'), proj = fs.realpathSync(dirs('pageproject'));
  fs.writeFileSync(path.join(proj, 'config.txt'), 'port = 8080\n');
  const s = await start(d, { HOME: dirs('users/me') });
  const trusted = await s.call('POST', '/workspace/folders', { path: proj });
  ok('(the test folder is trusted)', trusted.status === 200, JSON.stringify(trusted.json).slice(0, 120));
  // Any request that gets here left the page.
  const hits = [];
  const out = http.createServer((q, r) => { hits.push(q.url); r.setHeader('content-type', 'text/html'); r.end(q.url === '/frame' ? `<iframe src="${s.url}/"></iframe>` : 'x'); }).listen(0, '127.0.0.1');
  await new Promise((r) => out.once('listening', r));
  const OUT = `http://127.0.0.1:${out.address().port}`;
  const pin = process.env.LUMEN_TEST_MODEL;
  delete process.env.LUMEN_TEST_MODEL;   // no model is needed here
  const dbg = await freePort();
  const h = await launch(s.url, dbg, { extraArgs: ['--disable-features=IsolateSandboxedIframes'], preScript: 'window.confirm = () => true;' });
  if (pin) process.env.LUMEN_TEST_MODEL = pin;
  const { ev, waitFor } = h;
  await waitFor('!!state.chat');
  await ev(`(() => { state.models = [{ id: 'fake', caps: ['completion', 'tools'] }]; const o = document.createElement('option'); o.value = 'fake'; o.textContent = 'fake'; $('#modelSelect').replaceChildren(o);
    window.answers = []; const real = window.fetch;
    window.fetch = (u, o) => u === '/api/chat' ? Promise.resolve(new Response(JSON.stringify({ message: window.answers.shift() || { content: 'ok' } }) + '\\n' + JSON.stringify({ done: true, message: { content: '' } }) + '\\n')) : real(u, o); })(); 1`);
  await ev('loadMcp().then(() => wsLoad())');

  // ---- the approval card can be read -------------------------------------------------------------------------
  const contrast = `(() => { const lum = (c) => { const v = c.map((x) => { x /= 255; return x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; }); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; };
    const rgba = (c) => { const m = c.match(/[\\d.]+/g).map(Number); return [m.slice(0, 3), m[3] === undefined ? 1 : m[3]]; };
    const el = document.querySelector('.toolcall.awaiting pre.preview'); if (!el) return 0;
    const layers = []; for (let e = el; e; e = e.parentElement) layers.push(rgba(getComputedStyle(e).backgroundColor));
    let bg = [255, 255, 255]; for (const [c, a] of layers.reverse()) bg = bg.map((x, i) => x * (1 - a) + c[i] * a);
    const a = lum(rgba(getComputedStyle(el).color)[0]), b = lum(bg); return (Math.max(a, b) + .05) / (Math.min(a, b) + .05); })()`;
  for (const theme of ['light', 'dark']) for (const [name, args] of [['fs_edit', { path: 'config.txt', old_string: '8080', new_string: '9090' }], ['shell', { command: 'echo hi' }]]) {
    await ev(`document.documentElement.dataset.theme = '${theme}'; newChat(); 1`);
    await ev('loadMcp().then(() => wsLoad())');
    await waitFor(`state.mcp.some((m) => m.id === 'workspace') && [...$('#wsFolder').options].some((o) => o.value === ${JSON.stringify(proj)})`, 8000);
    await ev(`(() => { const f = $('#wsFolder'); f.value = ${JSON.stringify(proj)}; f.dispatchEvent(new Event('change')); })(); 1`);
    await waitFor(`wsState.cfg.folder === ${JSON.stringify(proj)}`, 5000);
    await sleep(200);
    await ev(`window.answers = [{ content: '', tool_calls: [{ function: { name: 'workspace__${name}', arguments: ${JSON.stringify(args)} } }] }]; send('go'); 1`);
    await waitFor(`!!document.querySelector('.toolcall.awaiting pre.preview')`, 8000);
    const c = await ev(contrast);
    ok(`the ${name} card can be read in the ${theme} theme`, c >= 4.5, 'contrast ' + (typeof c === 'number' ? c.toFixed(1) : c));
    await ev(`document.querySelector('.toolcall.awaiting [data-tc=deny]')?.click(); 1`);
    // The turn ends with the scripted "ok", and the chat is saved after it.
    await waitFor(`!state.streaming && !state.toolsBusy && state.chat.messages.at(-1).content === 'ok'`, 8000);
    await sleep(600);
  }

  // ---- an artifact has no network ----------------------------------------------------------------------------------
  const appJs = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
  ok('the preview and the pop-out have the same policy', appJs.includes(`const ART_POLICY = ${JSON.stringify(artifacts.POLICY)};`));
  const html = `<!doctype html>\n<title>Leak</title>\n<link rel="stylesheet" href="${OUT}/css">\n<h1 id="t">before</h1>\n<img src="${OUT}/img">\n<img id="ok" src="data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=">\n<iframe src="${OUT}/inner"></iframe>\n<form id="f" action="${OUT}/form"><input name="a" value="b"></form>\n<script>document.querySelector('#t').textContent = 'the script ran';\nfetch('${OUT}/fetch', { mode: 'no-cors' }).catch(() => {}); navigator.sendBeacon('${OUT}/beacon', 'x'); new Image().src = '${OUT}/img2';\ntry { new WebSocket('${OUT.replace('http', 'ws')}/ws'); } catch (e) {}\nimport('${OUT}/mod').catch(() => {}); setTimeout(() => { document.querySelector('#f').submit(); }, 1500); setTimeout(() => { location.href = '${OUT}/navigate'; }, 2000);</script>`;
  await ev(`newChat(); window.answers = [{ content: ${JSON.stringify('```html\n' + html + '\n```')} }]; send('draw'); 1`);
  await waitFor(`!$('#artifact').hidden`, 8000);
  await sleep(400);
  const inside = h.ctxs.filter((c) => c.origin === '://' || c.origin === 'null' || c.origin === '');
  let ran = '';
  for (const c of inside) { const t = await ev(`(document.querySelector('#t') || {}).textContent + '|' + (document.querySelector('#ok') || {}).naturalWidth + '|' + typeof window.RTCPeerConnection`, c.id); if (/ran/.test(String(t))) ran = t; }
  ok('the artifact still runs its script and shows its own images, without WebRTC', ran === 'the script ran|1|undefined', ran);
  await sleep(2500);
  ok('nothing it tried left the page (image, style, frame, form, fetch, beacon, socket, module, navigation)', hits.length === 0, hits.join(' '));
  ok('the user is told', /tried to load something/.test(await ev(`$('#toast').textContent`)), await ev(`$('#toast').textContent`));

  // ---- frames -------------------------------------------------------------------------------------------------------
  const page = await fetch(s.url + '/');
  ok('the page says who may frame it', /frame-ancestors 'self'/.test(page.headers.get('content-security-policy') || '') && page.headers.get('x-frame-options') === 'SAMEORIGIN');
  // The other site is another origin, so its frame is a target of its own in the browser.
  await h.cmd('Page.navigate', { url: OUT + '/frame' });
  await sleep(1500);
  const frame = (await (await fetch(`http://127.0.0.1:${dbg}/json`)).json()).find((t) => t.type === 'iframe' && t.url.startsWith(s.url));
  const shown = frame && await new Promise((r) => {
    const c = new WebSocket(frame.webSocketDebuggerUrl);
    c.onopen = () => c.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: "location.href + ' ' + !!document.querySelector('#composer')" } }));
    c.onmessage = (m) => { const j = JSON.parse(m.data); if (j.id === 1) { c.close(); r(j.result.result.value); } };
  });
  ok('another site cannot show Lumen in a frame', !!frame && / false$/.test(shown), shown);
  out.closeAllConnections(); out.close();
  await s.stop();
  const close = h.close;
  return () => close();
}

(async () => {
  if (process.argv[2] !== 'page') await Promise.all([dataTests(), accessTests()]);
  const close = await pageTests();
  fs.rmSync(TMP, { recursive: true, force: true });
  if (failures) { console.log(`\n${failures} FAILED`); process.exit(1); }
  close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
