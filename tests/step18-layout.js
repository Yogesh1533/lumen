// Step 18 — the layout and the keyboard: every header button can be reached at every width,
// the view stays where the user scrolled while an answer comes, chats can be opened,
// renamed and deleted with the keyboard alone, and a phone starts on the chat. No model is
// needed: the answers are scripted in the page.
const { spawn } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { launch, sleep } = require('./lib/cdplib');

const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(process.env.LUMEN_TEST_TMP || os.tmpdir(), 'lumen-layout-'));
const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
delete process.env.LUMEN_TEST_MODEL;

(async () => {
  const port = await freePort(), url = `http://localhost:${port}`;
  const server = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: { ...process.env, PORT: String(port), LUMEN_SECRETS: 'file', LUMEN_DATA: path.join(TMP, 'chats.json'), OLLAMA_BASE_URL: 'http://127.0.0.1:1' }, stdio: 'ignore' });
  process.on('exit', () => { try { server.kill('SIGKILL'); } catch { /* gone */ } });
  for (let i = 0; i < 80; i++) { try { if ((await fetch(url + '/api/config')).ok) break; } catch { /* not yet */ } await sleep(100); }
  const post = async (u, body) => (await fetch(url + '/api' + u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
  const get = async (u) => (await fetch(url + '/api' + u)).json();
  const long = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `message ${i}\n\n` + 'text '.repeat(60) }));
  const ids = {};
  for (const t of ['One', 'Two', 'Three']) ids[t] = (await post('/chats', { title: t, messages: long })).id;
  await post('/projects', { name: 'A project with quite a long name' });

  const h = await launch(url, await freePort(), { preScript: `window.confirm = () => true; window.prompt = () => 'Renamed by keyboard';` });
  const { ev, ok, waitFor, cmd } = h;
  const size = async (width, height, mobile = false) => { await cmd('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile }); await sleep(250); };
  const PREP = `(() => { state.models = [{ id: 'a-model-with-a-rather-long-name:35b', caps: ['completion', 'thinking'] }]; const o = document.createElement('option'); o.value = o.textContent = state.models[0].id; $('#modelSelect').replaceChildren(o); updateThinkUI(); })(); 1`;
  await waitFor('!!state.chat'); await ev('state.ready.then(() => 1)'); await ev(PREP);

  // ---- the header ------------------------------------------------------------------------
  const IDS = ['modelSelect', 'styleSelect', 'thinkWrap', 'tempWrap', 'toolsBtn', 'wsBtn', 'controlsBtn', 'moreBtn', 'findBtn', 'exportChatBtn', 'compareBtn', 'sideChatBtn', 'splitBtn', 'libBtn', 'skillsBtn', 'usageBtn'];
  const reach = `(() => { $('#moreMenu').showPopover(); const bad = ${JSON.stringify(IDS)}.filter((id) => { const r = document.getElementById(id).getBoundingClientRect(); return !(r.width > 0 && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight); });
    $('#moreMenu').hidePopover(); return bad.join() + '|' + (document.documentElement.scrollWidth > innerWidth) + '|' + [...$('#moreMenu').children].filter((e) => !e.matches('hr')).length; })()`;
  for (const [w, hh] of [[1920, 1080], [1470, 956], [1440, 900], [1280, 800], [1024, 768], [820, 1180], [390, 844], [320, 640]]) {
    await size(w, hh);
    const r = String(await ev(reach));
    ok(`${w} px: every button is on the screen or in the menu, and the page does not scroll sideways`, r.startsWith('|false|'), r);
  }
  await size(1280, 800);
  ok('at 1280 px the everyday buttons are in the header', (await ev(`['toolsBtn', 'thinkWrap', 'styleSelect'].every((id) => document.getElementById(id).parentNode === document.querySelector('header'))`)) === true);
  await ev(`selectProject(state.projects[0].id).then(() => 1)`); await sleep(200);
  ok('… and still all in reach with a project open', String(await ev(reach)).startsWith('|false|'), await ev(reach));
  await ev('selectProject(null).then(() => 1)');
  await size(1920, 1080);
  ok('with room again everything is back, in the old order', (await ev(`[...document.querySelector('header').children].filter((e) => e.id && e.id !== 'moreMenu').map((e) => e.id).join()`)) === 'openSide,projChip,modelSelect,styleSelect,thinkWrap,tempWrap,toolsBtn,wsBtn,controlsBtn,moreBtn');
  await ev(`$('#moreBtn').click(); 1`); await sleep(100);
  const open = await ev(`$('#moreMenu').matches(':popover-open')`);
  await ev(`$('#usageBtn').click(); 1`); await sleep(200);
  ok('a choice opens its dialog and closes the menu', open === true && (await ev(`!$('#moreMenu').matches(':popover-open') && $('#usageDlg').open`)) === true);
  await ev(`document.querySelectorAll('dialog[open]').forEach((d) => d.close()); 1`);

  ok('the Thinking switch is only there for a model that has it', (await ev(`(() => { const w = $('#thinkWrap'), on = getComputedStyle(w).display; state.models[0].caps = ['completion']; updateThinkUI(); const off = getComputedStyle(w).display; state.models[0].caps.push('thinking'); updateThinkUI(); return on + '|' + off; })()`)) === 'flex|none');

  // ---- the view while an answer comes ------------------------------------------------------
  await size(1280, 800);
  await ev(`openChat(${JSON.stringify(ids.One)}).then(() => 1)`); await ev(PREP);
  await ev(`(() => { const f = window.fetch; window.fetch = (u, o) => u === '/api/title' ? Promise.resolve(new Response('{"title":""}')) : u !== '/api/chat' ? f(u, o) : Promise.resolve(new Response(new ReadableStream({ async start(c) { const e = new TextEncoder(); for (let i = 0; i < 70; i++) { if (o.signal.aborted) { c.error(new DOMException('x', 'AbortError')); return; } c.enqueue(e.encode(JSON.stringify({ message: { content: 'line ' + i + '\\n\\n' } }) + '\\n')); await new Promise((r) => setTimeout(r, 40)); } c.close(); } }))); })(); 1`);
  const pos = async () => JSON.parse(await ev(`JSON.stringify([Math.round($('#messages').scrollTop), $('#messages').scrollHeight - $('#messages').clientHeight, !!state.streaming, $('#toEnd').hidden])`));
  await ev(`send('go'); 1`); await sleep(900);
  let p = await pos();
  ok('the view follows the answer', p[2] && p[1] - p[0] < 60 && p[3], p);
  await ev(`$('#messages').scrollTo({ top: 300, behavior: 'instant' }); 1`); await sleep(700);
  p = await pos();
  ok('after scrolling up it stays there, and "Latest" is offered', p[2] && p[0] === 300 && !p[3], p);
  await waitFor('!state.streaming', 6000); await sleep(400);
  p = await pos();
  ok('… also when the answer ends', p[0] === 300 && !p[3], p);
  await ev(`$('#toEnd').click(); 1`); await sleep(150);
  p = await pos();
  ok('"Latest" goes to the end and disappears', p[1] - p[0] < 5 && p[3], p);
  await ev(`$('#messages').scrollTo({ top: 300, behavior: 'instant' }); 1`); await sleep(100);
  await ev(`send('again'); 1`); await sleep(500);
  p = await pos();
  ok('a new question is followed again', p[1] - p[0] < 60, p);
  await ev(`$('#stopBtn').click(); 1`); await sleep(300);

  // ---- the keyboard ------------------------------------------------------------------------------
  const press = async (key, code, vk, modifiers = 0) => { await cmd('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, modifiers, ...(key === 'Enter' ? { text: '\r' } : {}) }); await cmd('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers }); await sleep(60); };
  const tabTo = async (want) => { for (let i = 0; i < 60; i++) { if ((await ev(`(() => { const e = document.activeElement, r = e.closest('[data-id]'); return (r ? r.dataset.id : '') + '/' + (e.dataset.a || (e.classList.contains('t') ? 't' : e.id)); })()`)) === want) return true; await press('Tab', 'Tab', 9); } return false; };
  await cmd('Page.bringToFront');
  await ev(`$('#search').focus(); 1`);
  ok('Tab reaches a chat in the list', await tabTo(ids.Two + '/t'));
  ok('… with a visible focus ring', (await ev(`getComputedStyle(document.activeElement).outlineStyle`)) === 'solid');
  await press('Enter', 'Enter', 13); await sleep(400);
  ok('Enter opens it', (await ev('state.chat.id')) === ids.Two);
  await ev(`$('#search').focus(); 1`);
  ok('Tab reaches its Rename button', await tabTo(ids.Two + '/ren') && (await ev(`document.activeElement.getBoundingClientRect().width`)) > 0);
  await press('Enter', 'Enter', 13); await sleep(500);
  ok('Enter renames it', (await get('/chats/' + ids.Two)).title === 'Renamed by keyboard');
  ok('the focus is still on that button after the list was drawn again', (await ev(`document.activeElement.dataset.a + document.activeElement.closest('[data-id]')?.dataset.id`)) === 'ren' + ids.Two);
  await tabTo(ids.Two + '/del');
  await press('Enter', 'Enter', 13); await sleep(600);
  ok('Enter deletes it', !(await get('/chats')).some((c) => c.id === ids.Two));
  ok('every icon button of a row has a name of its own', (await ev(`[...document.querySelectorAll('#chatList .acts button')].every((b) => /: ./.test(b.getAttribute('aria-label')))`)) === true);

  // ---- a phone ---------------------------------------------------------------------------------------
  await size(390, 844, true);
  await cmd('Emulation.setTouchEmulationEnabled', { enabled: true });
  await cmd('Page.reload'); await sleep(1200); await waitFor('!!state.chat && state.chats.length > 0');
  const side = `(() => { const r = $('#sidebar').getBoundingClientRect(); return r.right > 0 && getComputedStyle($('#sidebar')).visibility === 'visible'; })()`;
  ok('a phone starts on the chat, not on the sidebar', (await ev(side)) === false);
  await ev(`$('#openSide').click(); 1`); await sleep(350);
  ok('the ☰ button opens it', (await ev(side)) === true && (await ev(`$('#openSide').getAttribute('aria-expanded')`)) === 'true');
  await ev(`document.querySelector('#chatList .chat[data-id="${ids.Three}"] .t').click(); 1`); await sleep(500);
  ok('choosing a chat opens it and closes the sidebar', (await ev('state.chat.id')) === ids.Three && (await ev(side)) === false);
  ok('nothing is wider than the phone', (await ev('document.documentElement.scrollWidth <= innerWidth')) === true);

  server.kill();
  h.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
