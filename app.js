'use strict';
const $ = id => document.getElementById(id);
// The local test server stands in for GitHub; everywhere else this is always the real API.
const API = location.hostname === 'localhost' ? '/api' : 'https://api.github.com';
const MAX_PHOTO = 30 * 1024 * 1024;
let photos = [];
let busy = false;

const load = k => { try { return localStorage.getItem('vat.' + k) || ''; } catch { return ''; } };
const save = (k, v) => v ? localStorage.setItem('vat.' + k, v) : localStorage.removeItem('vat.' + k);

function say(el, text, cls = '') { el.textContent = text; el.className = 'msg ' + cls; }

async function gh(path, opts = {}, creds = {}) {
  const repo = creds.repo || load('repo'), token = creds.token || load('token');
  let res;
  try {
    res = await fetch(`${API}/repos/${repo}${path}`, {
      method: opts.method || 'GET', cache: 'no-store',
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      body: opts.body ? JSON.stringify(opts.body) : undefined
    });
  } catch { throw Object.assign(new Error('No connection to GitHub. Check the internet and try again.'), { status: 0 }); }
  if (res.ok) return res.json();
  const text = {
    401: 'GitHub rejected the access key. It may have expired. Update it in Settings.',
    403: 'GitHub refused this. The key needs Contents: Read and write, or GitHub is limiting requests for now.',
    404: 'GitHub cannot find that repo with this key. Check the name and which repo the key covers.',
    409: 'The repo is empty. Add a README to it on GitHub, then try again.'
  }[res.status] || `GitHub returned an error (${res.status}). Try again.`;
  throw Object.assign(new Error(text), { status: res.status });
}

const pause = ms => new Promise(r => setTimeout(r, ms));
async function retry(fn) {
  for (let i = 0; ; i++) {
    try { return await fn(); }
    catch (e) { if (i === 2 || (e.status && e.status < 500)) throw e; await pause(1500 * (i + 1)); }
  }
}

const base64 = file => new Promise((ok, no) => {
  const r = new FileReader();
  r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1));
  r.onerror = () => no(new Error(`Could not read ${file.name}. Remove it and add it again.`));
  r.readAsDataURL(file);
});

/* Settings */
function showScreen() {
  const ready = load('repo') && load('token');
  $('app').hidden = !ready;
  $('settings').hidden = !!ready;
  $('repo').value = load('repo');
  $('token').value = load('token');
  if (ready) refresh();
}
$('openSettings').onclick = () => { $('settings').hidden = !$('settings').hidden; };
$('forget').onclick = () => { save('repo', ''); save('token', ''); say($('settingsMsg'), 'Removed from this device.'); showScreen(); };
$('settingsForm').onsubmit = async e => {
  e.preventDefault();
  const repo = $('repo').value.trim().replace(/^https:\/\/github\.com\//, '').replace(/(\.git)?\/?$/, '');
  const token = $('token').value.trim(), msg = $('settingsMsg');
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return say(msg, 'Write the repo as username/repo-name.', 'bad');
  say(msg, 'Checking…');
  try {
    const info = await gh('', {}, { repo, token });
    if (!info.private) return say(msg, 'That repo is public. Tax records must go to a private repo, so it was not connected.', 'bad');
    save('repo', repo); save('token', token);
    say(msg, ''); showScreen();
  } catch (err) { say(msg, err.message, 'bad'); }
};

/* Photos */
function addFiles(input) {
  const bad = [];
  for (const file of input.files) {
    if (!['image/jpeg', 'image/png'].includes(file.type)) bad.push(`${file.name} is not a JPG or PNG`);
    else if (file.size > MAX_PHOTO) bad.push(`${file.name} is over 30 MB`);
    else if (photos.some(p => p.file.name === file.name && p.file.size === file.size && p.file.lastModified === file.lastModified)) bad.push(`${file.name} is already added`);
    else photos.push({ file, url: URL.createObjectURL(file), sha: null });
  }
  input.value = '';
  say($('msg'), bad.length ? 'Skipped: ' + bad.join('; ') + '.' : '', 'bad');
  draw();
}
$('pick').onclick = () => $('files').click();
$('snap').onclick = () => $('camera').click();
$('files').onchange = e => addFiles(e.target);
$('camera').onchange = e => addFiles(e.target);

function button(text, label, off, fn) {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'quiet'; b.textContent = text; b.setAttribute('aria-label', label);
  b.disabled = off || busy; b.onclick = fn;
  return b;
}
function draw() {
  $('photos').replaceChildren(...photos.map((p, i) => {
    const li = document.createElement('li'), img = document.createElement('img'), bar = document.createElement('div'), n = document.createElement('span');
    img.src = p.url; img.alt = `Page ${i + 1}: ${p.file.name}`; n.textContent = i + 1;
    const swap = d => () => { [photos[i], photos[i + d]] = [photos[i + d], photos[i]]; draw(); };
    bar.append(button('←', `Move page ${i + 1} earlier`, i === 0, swap(-1)), n,
      button('→', `Move page ${i + 1} later`, i === photos.length - 1, swap(1)),
      button('✕', `Remove page ${i + 1}`, false, () => { URL.revokeObjectURL(p.url); photos.splice(i, 1); draw(); }));
    li.append(img, bar);
    return li;
  }));
  $('send').disabled = busy || !photos.length;
  $('send').textContent = photos.length ? `Send ${photos.length} photo${photos.length > 1 ? 's' : ''}` : 'Send photos';
  for (const id of ['pick', 'snap', 'openSettings', 'name', 'notes']) $(id).disabled = busy;
  document.getElementsByName('kind').forEach(r => { r.disabled = busy; });
}

/* Send: every photo is stored first, then one commit makes the whole register appear at once. */
function newId() {
  const d = new Date(), z = n => String(n).padStart(2, '0');
  const rnd = [...crypto.getRandomValues(new Uint8Array(3))].map(b => b.toString(16).padStart(2, '0')).join('');
  return `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}-${rnd}`;
}
$('uploadForm').onsubmit = async e => {
  e.preventDefault();
  if (busy || !photos.length) return;
  const name = $('name').value.trim(), msg = $('msg'), bar = $('bar');
  if (!name) return say(msg, 'Give the register a name.', 'bad');
  busy = true; draw();
  bar.hidden = false; bar.max = photos.length + 1; bar.value = 0;
  try {
    const { default_branch: branch } = await retry(() => gh(''));
    for (const [i, p] of photos.entries()) {
      say(msg, `Sending photo ${i + 1} of ${photos.length}. Keep this page open.`);
      if (!p.sha) {
        const content = await base64(p.file);
        p.sha = (await retry(() => gh('/git/blobs', { method: 'POST', body: { content, encoding: 'base64' } }))).sha;
      }
      bar.value = i + 1;
    }
    const id = newId(), dir = `batches/${id}`;
    const files = photos.map((p, i) => ({ path: `photos/${String(i + 1).padStart(3, '0')}.${p.file.type === 'image/png' ? 'png' : 'jpg'}`, original: p.file.name, sha: p.sha }));
    const info = { id, name, kind: document.querySelector('[name=kind]:checked').value, notes: $('notes').value.trim(), sent: new Date().toISOString(), photos: files.map(({ path, original }) => ({ path, original })) };
    const tree = [{ path: `${dir}/batch.json`, mode: '100644', type: 'blob', content: JSON.stringify(info, null, 2) },
      ...files.map(f => ({ path: `${dir}/${f.path}`, mode: '100644', type: 'blob', sha: f.sha }))];
    for (let i = 0; ; i++) {
      const head = (await retry(() => gh(`/git/ref/heads/${branch}`))).object.sha;
      const base = (await retry(() => gh(`/git/commits/${head}`))).tree.sha;
      const t = await retry(() => gh('/git/trees', { method: 'POST', body: { base_tree: base, tree } }));
      const c = await retry(() => gh('/git/commits', { method: 'POST', body: { message: `Add register ${id}`, tree: t.sha, parents: [head] } }));
      try { await gh(`/git/refs/heads/${branch}`, { method: 'PATCH', body: { sha: c.sha } }); break; }
      catch (err) {
        if (err.status === 422 && i < 4) { await pause(800); continue; } // someone else committed in between
        if (err.status === 0 || err.status >= 500) { // the reply was lost: check before sending twice
          const now = (await retry(() => gh(`/git/ref/heads/${branch}`))).object.sha;
          if (now === c.sha) break;
          if (i < 4) continue;
        }
        throw err;
      }
    }
    const n = photos.length;
    photos.forEach(p => URL.revokeObjectURL(p.url));
    photos = []; $('uploadForm').reset();
    say(msg, `Sent ${n} photo${n > 1 ? 's' : ''} of ${name}.`, 'good');
    refresh();
  } catch (err) { say(msg, `Not sent. ${err.message} Your photos are still here, so you can press Send again.`, 'bad'); }
  busy = false; bar.hidden = true; draw();
};

/* Sent registers */
const LABEL = { working: 'Claude is reading it', draft_ready: 'Email draft ready to check', needs_attention: 'Needs your attention' };
const bytes = async sha => Uint8Array.from(atob((await gh(`/git/blobs/${sha}`)).content.replace(/\s/g, '')), c => c.charCodeAt(0));
const json = async sha => JSON.parse(new TextDecoder().decode(await bytes(sha)));

async function download(name, sha, btn) {
  btn.disabled = true;
  try {
    const url = URL.createObjectURL(new Blob([await bytes(sha)])), a = document.createElement('a');
    a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (err) { say($('msg'), err.message, 'bad'); }
  btn.disabled = false;
}
async function refresh() {
  const list = $('batches'), line = t => { const li = document.createElement('li'); li.textContent = t; return li; };
  $('refresh').disabled = true;
  try {
    const { default_branch: branch } = await gh('');
    const { tree } = await gh(`/git/trees/${branch}?recursive=1`);
    const found = {};
    for (const f of tree) {
      const m = f.type === 'blob' && f.path.match(/^batches\/([\w-]+)\/(.+)$/);
      if (m) (found[m[1]] ||= {})[m[2]] = f.sha;
    }
    const ids = Object.keys(found).filter(id => found[id]['batch.json']).sort().reverse().slice(0, 15);
    const rows = await Promise.all(ids.map(async id => {
      const f = found[id], b = await json(f['batch.json']), s = f['status.json'] ? await json(f['status.json']) : {};
      const li = document.createElement('li'), title = document.createElement('strong'), meta = document.createElement('p');
      title.textContent = b.name;
      meta.textContent = `${b.kind === 'purchase' ? 'Purchase' : 'Sales'}, ${b.photos.length} photos, ${new Date(b.sent).toLocaleString()}`;
      const state = document.createElement('div'); state.textContent = LABEL[s.state] || 'Waiting for your PC';
      li.append(title, meta, state);
      if (s.message) { const p = document.createElement('p'); p.textContent = s.message; li.append(p); }
      const outs = Object.keys(f).filter(k => k.startsWith('output/'));
      if (outs.length) {
        const row = document.createElement('div'); row.className = 'row';
        for (const k of outs) { const n = k.slice(7), btn = button(/\.pdf$/i.test(n) ? 'Download PDF' : 'Download Excel', `Download ${n}`, false, () => download(n, f[k], btn)); btn.disabled = false; row.append(btn); }
        li.append(row);
      }
      return li;
    }));
    list.replaceChildren(...(rows.length ? rows : [line('Nothing sent yet.')]));
  } catch (err) { list.replaceChildren(line(err.message)); }
  $('refresh').disabled = false;
}
$('refresh').onclick = refresh;
addEventListener('beforeunload', e => { if (busy) e.preventDefault(); });
draw(); showScreen();
