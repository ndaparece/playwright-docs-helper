import { el } from './markdown.js';

const $ = (selector) => document.querySelector(selector);
let code = '';

async function call(url, body) {
  const res = await fetch(url, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (res.ok) return data;
  if (res.status === 401 || res.status === 403) $('#app').hidden = true;
  throw new Error(res.status === 401 ? 'Log in with your owner code first. Go back to the app to do this.' : data.error ?? 'Something went wrong. Please try again.');
}

async function attempt(button, action) {
  if (button) button.disabled = true;
  $('#message').hidden = true;
  try { await action(); }
  catch (err) {
    $('#message').textContent = err instanceof TypeError ? 'Could not reach the server. Check your connection and try again.' : err.message;
    $('#message').hidden = false;
  } finally { if (button) button.disabled = false; }
}

function row(item) {
  const button = el('button', { type: 'button', textContent: item.active ? 'Turn off' : 'Turn on' });
  button.setAttribute('aria-label', `${button.textContent} the code for ${item.name}`);
  button.onclick = () => attempt(button, async () => { await call(`/api/admin/codes/${item.id}`, { active: !item.active }); await load(); });
  return el('li', { className: `panel${item.active ? '' : ' off'}` },
    el('div', {}, el('b', { textContent: item.name }), el('small', { textContent: `${item.active ? '' : 'Off. '}Today ${item.usedToday} of ${item.dailyLimit}, ${item.usedTotal} in total` })), button);
}

async function load() {
  const { today, days, codes } = await call('/api/admin');
  $('#total').textContent = `${today.total} of ${today.limit}`;
  $('#mine').textContent = `${today.owner} of ${today.ownerLimit}`;
  $('#week').textContent = days.reduce((sum, d) => sum + d.count, 0);
  $('#codes').replaceChildren(...codes.map(row));
  $('#empty').hidden = codes.length > 0;
  $('#app').hidden = false;
}

async function copy(button, text) {
  const label = button.textContent;
  try { await navigator.clipboard.writeText(text); button.textContent = 'Copied'; } catch { button.textContent = 'Copy failed'; }
  setTimeout(() => { button.textContent = label; }, 1800);
}

$('#new-code').addEventListener('submit', (e) => {
  e.preventDefault();
  attempt(e.submitter, async () => {
    const name = $('#name').value.trim();
    ({ code } = await call('/api/admin/codes', { name, dailyLimit: Number($('#limit').value) }));
    $('#made-text').textContent = `Code for ${name}. Copy it now, because it is shown only once.`;
    $('#made-code').textContent = code;
    $('#made').hidden = false;
    $('#name').value = '';
    await load();
  });
});
$('#copy-code').addEventListener('click', (e) => copy(e.target, code));
$('#copy-link').addEventListener('click', (e) => copy(e.target, `${location.origin}/#code=${code}`));

attempt(null, load);
