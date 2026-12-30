import { el, inline, render } from './markdown.js';

const $ = (selector) => document.querySelector(selector);
const MODES = {
  learn: { label: 'What do you want to learn?', button: 'Explain it', title: 'Explanation',
    examples: ['What is auto-waiting?', 'When should I use fixtures instead of beforeEach?', 'What is the difference between toBeVisible and isVisible?'] },
  script: { label: 'What should the test do?', button: 'Write the script', title: 'Test script',
    examples: ['Log in once and reuse the session in all tests', 'Mock an API error and check the message on the page', 'Upload a PDF and check that its name appears'] },
};
const OFFLINE = 'Could not reach the server. Check your connection and try again.';
let busy = false;
let question = '';
const earlier = [];

const mode = () => $('input[name=mode]:checked').value;
const show = (node, text) => { node.textContent = text ?? ''; node.hidden = !text; };

function setMode() {
  const settings = MODES[mode()];
  $('#ask-form').hidden = !settings;
  $('#interview').hidden = Boolean(settings);
  $('#result').hidden = true;
  show($('#message'));
  if (!settings) return;
  $('#question-label').textContent = settings.label;
  $('#ask').textContent = settings.button;
  $('#examples').replaceChildren(...settings.examples.map((text) =>
    el('button', { type: 'button', textContent: text, onclick: () => { $('#question').value = text; $('#question').focus(); } })));
}

async function request(url, body) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (res.ok) return res;
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && url !== '/api/login') showLogin(data.error); // the code was turned off, or the session ended
  throw new Error(data.error ?? 'Something went wrong. Please try again.');
}

function showLogin(message) {
  $('#app').hidden = true;
  $('#login').hidden = false;
  show($('#login-message'), message);
  $('#code').focus();
}

function showApp(user) {
  $('#login').hidden = true;
  $('#app').hidden = false;
  $('#code').value = '';
  $('#account-text').textContent = `${user.name}: ${Math.max(0, user.limit - user.used)} of ${user.limit} requests left today`;
  $('#admin-link').hidden = user.role !== 'owner';
}

async function login(code) {
  const button = $('#login-form button');
  button.disabled = true;
  show($('#login-message'));
  try { showApp(await (await request('/api/login', { code })).json()); }
  catch (err) { showLogin(err instanceof TypeError ? OFFLINE : err.message); }
  finally { button.disabled = false; }
}

async function refreshAccount() {
  const res = await fetch('/api/me');
  if (res.ok) showApp(await res.json());
  else if (res.status === 401) showLogin();
  else showLogin('The app could not start. Please reload the page.');
}

async function copy(button, text) {
  try { await navigator.clipboard.writeText(text); button.textContent = 'Copied'; } catch { button.textContent = 'Copy failed'; }
  setTimeout(() => { button.textContent = 'Copy code'; }, 1800);
}

function showSources(sources) {
  // Two parts of the same section share one line, such as "[4] [7] Authentication: Basic".
  const byUrl = new Map();
  sources.forEach((s, i) => {
    const key = s.url || `${s.page}\n${s.title}`; // your own notes have no link
    byUrl.set(key, { ...s, numbers: [...(byUrl.get(key)?.numbers ?? []), `[${i + 1}]`] });
  });
  $('#sources ul').replaceChildren(...[...byUrl.values()].map((s) => {
    const name = s.title.startsWith(s.page) ? s.title : `${s.page}: ${s.title}`;
    return el('li', {}, `${s.numbers.join(' ')} `, s.url ? el('a', { href: s.url, target: '_blank', rel: 'noopener', textContent: name }) : name);
  }));
  $('#sources').hidden = !sources.length;
}

// Runs one action at a time, and shows its progress and errors in the same place.
async function run(status, action) {
  if (busy) return;
  busy = true;
  const controls = document.querySelectorAll('form button, #modes input');
  controls.forEach((c) => { c.disabled = true; });
  show($('#message'));
  show($('#status'), status);
  try { await action(); }
  catch (err) { show($('#message'), err instanceof TypeError ? OFFLINE : err.message); }
  finally {
    busy = false;
    controls.forEach((c) => { c.disabled = false; });
    show($('#status'));
    if (!$('#app').hidden) refreshAccount().catch(() => {});
  }
}

$('#modes').addEventListener('change', setMode);

$('#ask-form').addEventListener('submit', (e) => {
  e.preventDefault();
  run('Searching the docs…', async () => {
    const current = mode();
    $('#result').hidden = true;
    const res = await request('/api/ask', { mode: current, question: $('#question').value });
    let sources = [], text = '', buffer = '', finished = false;
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        const event = JSON.parse(line);
        if (event.error) throw new Error(event.error);
        if (event.done) finished = true;
        if (event.sources) { sources = event.sources; show($('#status'), 'Writing the answer…'); }
        if (event.text) text += event.text;
      }
      if (text) {
        $('#result-title').textContent = MODES[current].title;
        $('#output').replaceChildren(...render(text, sources, copy));
        $('#result').hidden = false;
        $('#sources').hidden = true;
      }
    }
    if (!finished) throw new Error('The answer stopped early. Please try again.');
    showSources(sources);
  });
});

$('#topic-form').addEventListener('submit', (e) => {
  e.preventDefault();
  run('Preparing a question…', async () => {
    const data = await (await request('/api/question', { topic: $('#topic').value, earlier })).json();
    question = data.question;
    earlier.push(question);
    if (earlier.length > 8) earlier.shift();
    $('#interview-question').replaceChildren(...inline(question, []));
    $('#answer').value = '';
    $('#answer-form').hidden = false;
    $('#result').hidden = true;
    $('#interview-question').focus();
  });
});

$('#answer-form').addEventListener('submit', (e) => {
  e.preventDefault();
  run('Checking your answer…', async () => {
    const r = await (await request('/api/check', { question, answer: $('#answer').value })).json();
    const verdict = { correct: 'Correct', partly: 'Partly correct', incorrect: 'Not correct yet' }[r.verdict];
    $('#result-title').textContent = 'Feedback';
    $('#output').replaceChildren(
      el('p', { className: `verdict ${r.verdict}`, textContent: verdict }),
      ...(r.good ? [el('h3', { textContent: 'What was good' }), ...render(r.good, r.sources, copy)] : []),
      ...(r.improve.length ? [el('h3', { textContent: 'What to improve' }), ...render(r.improve.map((s) => `- ${s}`).join('\n'), r.sources, copy)] : []),
      el('h3', { textContent: 'A strong answer' }), ...render(r.sample, r.sources, copy));
    showSources(r.sources);
    $('#result').hidden = false;
    $('#result-title').focus();
  });
});

$('#login-form').addEventListener('submit', (e) => { e.preventDefault(); login($('#code').value); });
$('#logout').addEventListener('click', async () => {
  await request('/api/logout', {}).catch(() => {});
  location.reload(); // also clears the questions and answers on the page
});

setMode();
// An invite link looks like /#code=ABCD-... The part after # is never sent to the server or its logs.
const invite = new URLSearchParams(location.hash.slice(1)).get('code');
if (invite) {
  history.replaceState(null, '', location.pathname);
  login(invite);
} else refreshAccount().catch(() => showLogin(OFFLINE));
