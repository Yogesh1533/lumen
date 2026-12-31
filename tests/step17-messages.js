// Step 17 — no message is lost: leaving a chat or reloading while the answer comes, no
// model or no consent, the same chat on two devices, an answer of the server that never
// arrives; a revert that would take later edits away asks first; a chat that is too long
// says so. No model is needed: the answers are scripted in the page.
const { spawn } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { launch, sleep } = require('./lib/cdplib');

const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(process.env.LUMEN_TEST_TMP || os.tmpdir(), 'lumen-msg-'));
let failures = 0;
const ok = (label, cond, extra = '') => { if (!cond) failures++; console.log((cond ? 'PASS ' : 'FAIL ') + label + (extra !== '' ? '  -> ' + String(extra).slice(0, 300) : '')); };
const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
delete process.env.LUMEN_TEST_MODEL;   // no model is needed here

// The page gets a scripted model: slow answers one word every 40 ms, and stops when it is told to.
const PREP = `(() => {
  const fake = [{ id: 'fake', caps: ['completion'] }];
  state.models = fake; const o = document.createElement('option'); o.value = 'fake'; o.textContent = 'fake'; $('#modelSelect').replaceChildren(o);
  if (window.realFetch) return;
  window.realFetch = window.fetch; window.words = 60; window.dropNext = false; window.chatCalls = 0;
  window.fetch = async (u, o) => {
    if (u === '/api/title') return new Response(JSON.stringify({ title: '' }));
    if (u !== '/api/chat') {
      const r = await window.realFetch(u, o);
      if (window.dropNext && o && o.method === 'PUT' && /"saveId"/.test(o.body || '')) { window.dropNext = false; throw new TypeError('the answer was lost'); }
      return r;
    }
    window.chatCalls++;
    const n = window.words, e = new TextEncoder(), line = (x) => e.encode(JSON.stringify(x) + '\\n');
    return new Response(new ReadableStream({ async start(c) {
      for (let i = 0; i < n; i++) { if (o.signal && o.signal.aborted) { c.error(new DOMException('stopped', 'AbortError')); return; } c.enqueue(line({ message: { content: 'word' + i + ' ' } })); await new Promise((r) => setTimeout(r, 40)); }
      c.enqueue(line({ done: true, message: { content: '' } })); c.close();
    } }));
  };
})(); 1`;

(async () => {
  const dir = path.join(TMP, 'data'), proj = path.join(TMP, 'project'), home = path.join(TMP, 'users', 'me');
  for (const d of [dir, proj, home]) fs.mkdirSync(d, { recursive: true });
  const port = await freePort(), url = `http://localhost:${port}`;
  const server = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: { ...process.env, HOME: home, PORT: String(port), LUMEN_SECRETS: 'file', LUMEN_DATA: path.join(dir, 'chats.json'), OLLAMA_BASE_URL: 'http://127.0.0.1:1' }, stdio: 'ignore' });
  process.on('exit', () => { try { server.kill('SIGKILL'); } catch { /* gone */ } });
  for (let i = 0; i < 80; i++) { try { if ((await fetch(url + '/api/config')).ok) break; } catch { /* not yet */ } await sleep(100); }
  const call = async (method, u, body) => { const r = await fetch(url + '/api' + u, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, json: await r.json().catch(() => null) }; };
  const all = async () => Promise.all((await call('GET', '/chats')).json.map(async (c) => (await call('GET', '/chats/' + c.id)).json));
  const holding = async (text) => (await all()).filter((c) => c.messages.some((m) => m.content.includes(text)));

  // Two browsers with profiles of their own: two devices.
  const opt = { preScript: 'window.confirm = (t) => { window.asked = t; return window.answer !== false; };' };
  const A = await launch(url, await freePort(), opt), B = await launch(url, await freePort(), opt);
  const ready = async (h) => { await h.waitFor('!!state.chat'); await h.ev('state.ready.then(() => 1)'); await h.ev(PREP); };
  await ready(A); await ready(B);
  const say = (h, t) => h.ev(`send(${JSON.stringify(t)}); 1`);
  const midway = (h) => h.waitFor(`!!state.streaming && /word3/.test(state.chat.messages.at(-1).content)`, 8000);
  const idle = async (h) => { await h.waitFor('!state.streaming && !state.toolsBusy && !state.sending', 12000); await h.ev('pendingSave(state.chat).then(() => 1)'); await sleep(150); };

  // ---- leaving while the answer comes -----------------------------------------------------
  await say(A, 'ALPHA question');
  await midway(A);
  let c = await holding('ALPHA');
  ok('the message is saved while the answer still comes', c.length === 1 && c[0].messages.length === 1, JSON.stringify(c.map((x) => x.messages.length)));
  await A.ev('newChat(); 1');
  await sleep(700);
  c = await holding('ALPHA');
  ok('New Chat keeps the message and the part of the answer', c.length === 1 && c[0].messages.length === 2 && /word3/.test(c[0].messages[1].content), JSON.stringify(c.map((x) => x.messages.length)));
  ok('no empty chat is left behind', (await all()).every((x) => x.messages.length > 0) && (await all()).length === 1, (await all()).length);
  ok('the new chat is empty and ready', (await A.ev('state.chat.messages.length === 0 && !state.streaming && !$("#sendBtn").hidden')) === true);
  const alpha = c[0].id;

  await say(A, 'BETA question');
  await midway(A);
  await A.ev(`openChat(${JSON.stringify(alpha)}).then(() => 1)`);
  await sleep(500);
  c = await holding('BETA');
  ok('opening another chat keeps the message in its own chat', c.length === 1 && c[0].id !== alpha && c[0].messages.length === 2, JSON.stringify(c.map((x) => x.messages.length)));
  ok('… and leaves the other chat alone', (await A.ev('state.chat.id')) === alpha && (await call('GET', '/chats/' + alpha)).json.messages.length === 2);

  await A.ev('newChat(); 1');
  await say(A, 'GAMMA question');
  await midway(A);
  await A.cmd('Page.reload'); await sleep(1200); await ready(A);
  c = await holding('GAMMA');
  ok('a reload keeps the message', c.length === 1 && c[0].messages[0].content === 'GAMMA question');
  const gamma = c[0].id;

  // A click on the chat that is open and at work does not stop it.
  await A.ev(`openChat(${JSON.stringify(gamma)}).then(() => 1)`);
  await A.ev('window.words = 12; 1');
  await say(A, 'GAMMA second');
  await A.waitFor('!!state.streaming');
  await A.ev(`openChat(${JSON.stringify(gamma)}).then(() => 1)`);
  await idle(A);
  ok('a click on the open chat does not stop its answer', /word11/.test((await call('GET', '/chats/' + gamma)).json.messages.at(-1).content));

  // Leaving while an answer is made again: the old version stays in its chat.
  await A.ev('window.words = 60; 1');
  const before = (await call('GET', '/chats/' + gamma)).json.messages;
  await A.ev(`document.querySelector('#messages').lastElementChild.querySelector('[data-act=regen]').click(); 1`);
  await A.waitFor('!!state.streaming');
  await A.ev(`openChat(${JSON.stringify(alpha)}).then(() => 1)`);
  await sleep(500);
  const after = (await call('GET', '/chats/' + gamma)).json.messages;
  ok('leaving during "Regenerate" loses no version', JSON.stringify(after).includes('word11') && after.length === before.length, `${before.length} -> ${after.length}`);
  ok('… and puts nothing into the chat that was opened', (await A.ev('state.chat.messages.length')) === 2);

  // ---- nothing was sent: the text comes back ---------------------------------------------------
  await A.ev(`newChat(); $('#modelSelect').replaceChildren(); $('#input').value = 'DELTA text'; state.pending = [{ kind: 'text', name: 'a.txt', text: 'x', size: 1 }]; send($('#input').value); 1`);
  await sleep(500);
  ok('without a model the text and the file stay in the box', (await A.ev(`$('#input').value + '|' + state.pending.length + '|' + state.chat.messages.length`)) === 'DELTA text|1|0', await A.ev(`$('#input').value + '|' + state.pending.length + '|' + state.chat.messages.length`));
  await A.ev(PREP);
  await A.ev(`window.old = hooks.beforeGenerate; hooks.beforeGenerate = async () => false; send($('#input').value); 1`);
  await sleep(500);
  ok('without consent as well', (await A.ev(`$('#input').value + '|' + state.pending.length + '|' + state.chat.messages.length`)) === 'DELTA text|1|0');
  await A.ev(`openChat(${JSON.stringify(gamma)}).then(() => { document.querySelector('.msg.user [data-act=edit]').click(); document.querySelector('.editbox').value = 'EDITED text'; document.querySelector('[data-act=editsave]').click(); })`);
  await sleep(500);
  ok('an edit that is not sent keeps the chat and the new text', (await A.ev(`(document.querySelector('.editbox') || {}).value + '|' + state.chat.messages.length + '|' + state.chat.messages[0].content`)) === `EDITED text|${after.length}|GAMMA question`, await A.ev(`(document.querySelector('.editbox') || {}).value + '|' + state.chat.messages.length + '|' + state.chat.messages[0].content`));
  await A.ev(`hooks.beforeGenerate = window.old; $('#input').value = ''; state.pending = []; renderChips(); renderAll(); 1`);

  // ---- the same chat on two devices ---------------------------------------------------------------
  await A.ev('window.words = 3; 1'); await B.ev('window.words = 3; 1');
  const open = (h, id) => h.ev(`openChat(${JSON.stringify(id)}).then(() => 1)`);
  await open(A, alpha); await open(B, alpha);
  await say(A, 'FROM-MINI'); await idle(A);
  const calls = await B.ev('window.chatCalls');
  await B.ev(`$('#input').value = 'FROM-AIR'; send('FROM-AIR'); 1`);
  await sleep(700);
  ok('an old copy is refreshed before it is answered', (await B.ev(`state.chat.messages.some((m) => m.content === 'FROM-MINI')`)) === true && (await B.ev('window.chatCalls')) === calls);
  ok('… the text stays in the box and the page says why', (await B.ev(`$('#input').value`)) === 'FROM-AIR' && /newer messages/.test(await B.ev(`$('#toast').textContent`)));
  await say(B, 'FROM-AIR'); await idle(B);
  const both = (await call('GET', '/chats/' + alpha)).json.messages.map((m) => m.content);
  ok('after that both messages are in the one chat', both.includes('FROM-MINI') && both.includes('FROM-AIR') && (await holding('FROM-MINI')).length === 1, both.length);
  await A.ev(`caughtUp = 0; window.dispatchEvent(new Event('focus')); 1`);
  ok('coming back to the window shows the newer messages', await A.waitFor(`state.chat.messages.some((m) => m.content === 'FROM-AIR')`, 4000));

  // Both answer at the same time: neither version is lost.
  await A.ev('window.words = 25; 1'); await B.ev('window.words = 25; 1');
  await Promise.all([say(A, 'SAME-TIME-A'), say(B, 'SAME-TIME-B')]);
  await idle(A); await idle(B); await sleep(400);
  const a2 = await holding('SAME-TIME-A'), b2 = await holding('SAME-TIME-B');
  ok('two answers at the same time: both are kept, one as a chat of its own', a2.length === 1 && b2.length === 1 && a2[0].id !== b2[0].id && a2[0].messages.at(-1).role === 'assistant' && b2[0].messages.at(-1).role === 'assistant', JSON.stringify([a2.length, b2.length]));
  const copy = a2[0].id === alpha ? b2[0] : a2[0], H = a2[0].id === alpha ? B : A;
  ok('the copy says what it is, and its window goes on in it', / \(copy\)$/.test(copy.title) && (await H.ev('state.chat.id')) === copy.id, copy.title);

  // A save that arrived, but whose answer did not (a tunnel that breaks): no false conflict.
  await H.ev('window.words = 3; window.dropNext = true; 1');
  await say(H, 'DROPPED-ANSWER'); await idle(H);
  await say(H, 'AFTER-THE-DROP'); await idle(H);
  c = await holding('DROPPED-ANSWER');
  ok('a lost answer of the server makes no second copy', c.length === 1 && c[0].id === copy.id && c[0].messages.some((m) => m.content === 'AFTER-THE-DROP'), c.length);
  ok('an old client that sends no version still saves', (await call('PUT', '/chats/' + copy.id, { messages: [{ role: 'user', content: 'old' }] })).status === 200);
  ok('a stale version is refused by the server', (await call('PUT', '/chats/' + copy.id, { rev: 1, messages: [] })).status === 409 && (await call('GET', '/chats/' + copy.id)).json.messages.length === 1);

  // ---- a message sent while the page still starts --------------------------------------------------------
  await A.ev(`pref('contLast', '1'); 1`);
  await A.cmd('Page.addScriptToEvaluateOnNewDocument', { source: `if (window === top) { const f = window.fetch; window.fetch = async (u, o) => { if (u === '/api/chats' && !o?.method) await new Promise((r) => setTimeout(r, 900)); return f(u, o); }; }` });
  await A.cmd('Page.reload'); await sleep(300);
  await A.waitFor(`typeof state !== 'undefined' && !!state.chat`, 6000);
  await A.ev(PREP); await A.ev('window.words = 5; 1');
  await say(A, 'EARLY-BIRD'); await sleep(1500); await idle(A);
  ok('"Continue last chat" does not take the page away from a message sent early', (await A.ev('state.chat.messages.map((m) => m.role).join() + state.chat.messages[0].content')) === 'user,assistantEARLY-BIRD', await A.ev('JSON.stringify(state.chat.messages.map((m) => m.content))'));
  ok('… and its tab is the active one', (await A.ev(`chatTabs.active === state.chat.id`)) === true);
  await A.ev(`pref('contLast', '0'); 1`);

  // ---- a revert asks before it takes later edits away ------------------------------------------------
  const real = fs.realpathSync(proj), f = path.join(real, 'config.txt');
  fs.writeFileSync(f, 'port = 8080\n');
  await call('POST', '/workspace/folders', { path: real });
  await call('PUT', '/workspace/session/' + alpha, { folder: real, mode: 'auto-edit' });
  const edit = async () => call('POST', '/mcp/call', { server: 'workspace', tool: 'fs_edit', session: alpha, arguments: { path: 'config.txt', old_string: '8080', new_string: '9090' } });
  ok('(the model edits the file)', !(await edit()).json.isError && fs.readFileSync(f, 'utf8').includes('9090'));
  fs.appendFileSync(f, 'my own line\n');
  const r = await call('POST', `/workspace/changes/${alpha}/revert`, {});
  ok('a revert over a later edit is refused, and names the file', r.status === 409 && r.json.edited[0] === 'config.txt' && fs.readFileSync(f, 'utf8').includes('my own line'), r.status);
  await A.ev('wsLoad().then(() => 1)'); await open(A, alpha); await sleep(400);
  await A.ev(`$('#wsChangesBtn').click(); window.answer = undefined; window.n = 0; window.confirm = (t) => { window.asked = t; return ++window.n === 1; }; 1`);
  await sleep(300);
  await A.ev(`$('#wsRevertAll').click(); 1`); await sleep(500);
  ok('the page asks a second time, and "no" keeps the edit', (await A.ev('window.n')) === 2 && /config\.txt/.test(await A.ev('window.asked')) && fs.readFileSync(f, 'utf8').includes('my own line'), await A.ev('window.asked'));
  await A.ev(`window.confirm = () => true; $('#wsRevertAll').click(); 1`); await sleep(500);
  ok('"yes" reverts', fs.readFileSync(f, 'utf8') === 'port = 8080\n');
  await edit();
  ok('without a later edit nothing extra is asked', (await call('POST', `/workspace/changes/${alpha}/revert`, {})).status === 200 && fs.readFileSync(f, 'utf8') === 'port = 8080\n');

  // ---- a chat that is too long ---------------------------------------------------------------------------
  ok('a normal chat shows no length note', (await A.ev(`$('#ctxNote').hidden`)) === true);
  await A.ev(`newChat(); state.chat.messages.push({ role: 'user', content: 'x'.repeat(200000) }); renderAll(); 1`);
  ok('a chat over 32k tokens says that its beginning is dropped', (await A.ev(`!$('#ctxNote').hidden && /beginning is dropped/.test($('#ctxNote').textContent)`)) === true, await A.ev(`$('#ctxNote').textContent`));
  await A.ev(`state.models = [{ id: 'fake', provider: 'Bionic', caps: [] }]; ctxNote(); 1`);
  ok('with a provider it says where to raise the limit', /in Bionic/.test(await A.ev(`$('#ctxNote').textContent`)));
  ok('a larger context length set by the user is used', (await A.ev(`(() => { $('#numCtx').value = 65536; const n = settings(200000).num_ctx; $('#numCtx').value = 4096; return n + '|' + settings(200000).num_ctx; })()`)) === '65536|32768');

  server.kill();
  if (failures) { console.log(`\n${failures} FAILED`); process.exit(1); }
  A.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
