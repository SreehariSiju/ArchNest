// In-page text prompt (window.prompt does not exist in the desktop app).
export function askText(title, value = '') {
  return new Promise((resolve) => {
    const m = document.createElement('div');
    m.className = 'modal show';
    m.innerHTML = `<div class="dialog"><header><h3></h3></header>
      <div class="form"><input type="text" class="full" style="width:100%"></div>
      <footer><span style="flex:1"></span><button data-a="no">Cancel</button><button data-a="ok" class="primary">OK</button></footer></div>`;
    m.querySelector('h3').textContent = title;
    const inp = m.querySelector('input');
    inp.value = value;
    const done = (v) => { m.remove(); resolve(v); };
    m.onclick = (e) => { const a = e.target.dataset?.a; if (a === 'ok') done(inp.value); else if (a === 'no' || e.target === m) done(null); };
    inp.onkeydown = (e) => { if (e.key === 'Enter') done(inp.value); if (e.key === 'Escape') done(null); };
    document.body.appendChild(m);
    setTimeout(() => { inp.focus(); inp.select(); }, 0);
  });
}

// In-app replacements for window.confirm / window.alert, styled like the rest of the app.
// askConfirm resolves true (OK) or false (Cancel, Esc, click outside). Enter = OK.
// opts: { title, ok, cancel, danger, check }
export function askConfirm(message, opts = {}) {
  return new Promise((resolve) => {
    const m = document.createElement('div');
    m.className = 'modal show';
    m.innerHTML = `<div class="dialog askDlg"><header><h3></h3></header>
      <div class="form askMsg"></div>
      ${opts.check ? '<label class="check" style="margin:0 16px 4px"><input type="checkbox" class="askChk"> <span></span></label>' : ''}
      <footer><span style="flex:1"></span>${opts.alert ? '' : '<button data-a="no"></button>'}<button data-a="ok" class="primary"></button></footer></div>`;
    const h = m.querySelector('h3');
    if (opts.title) h.textContent = opts.title; else h.parentElement.remove();
    m.querySelector('.askMsg').textContent = message;
    if (opts.check) m.querySelector('.askChk + span').textContent = opts.check;
    const ok = m.querySelector('[data-a="ok"]');
    ok.textContent = opts.ok || 'OK';
    if (opts.danger) ok.classList.add('danger');
    const no = m.querySelector('[data-a="no"]');
    if (no) no.textContent = opts.cancel || 'Cancel';
    const prevFocus = document.activeElement;
    // with opts.check: OK resolves 'checked' when the box is ticked (still truthy)
    const done = (v) => { if (v && opts.check && m.querySelector('.askChk').checked) v = 'checked'; m.remove(); document.removeEventListener('keydown', key, true); if (prevFocus && prevFocus.focus) prevFocus.focus(); resolve(v); };
    const key = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false); }
      else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); done(true); }
    };
    m.onclick = (e) => { const a = e.target.dataset?.a; if (a === 'ok') done(true); else if (a === 'no' || e.target === m) done(false); };
    document.addEventListener('keydown', key, true);
    document.body.appendChild(m);
    setTimeout(() => ok.focus(), 0);
  });
}
export const showAlert = (message, opts = {}) => askConfirm(message, { ...opts, alert: true });

// Send feedback: three choices, each opens the matching GitHub issue form in the browser.
// Only the app version goes into the link, nothing about the user or their models.
const REPO = 'https://github.com/SreehariSiju/ArchNest';
export function openFeedback(version) {
  const m = document.createElement('div');
  m.className = 'modal show';
  m.innerHTML = `<div class="dialog askDlg fbDlg"><header><h3>Send feedback</h3><button class="close" data-a="no" title="Close">✕</button></header>
    <div class="form askMsg">
      <p>Thanks for trying ArchNest! Pick one. It opens a short form on GitHub in your browser.</p>
      <button class="fbOpt" data-t="feedback.yml"><b>Share your experience</b><span>How it went, what you print, what you like or miss.</span></button>
      <button class="fbOpt" data-t="bug.yml"><b>Report a problem</b><span>Something broke, looked wrong or printed wrong.</span></button>
      <button class="fbOpt" data-t="feature.yml"><b>Suggest a feature</b><span>Something that would save you time.</span></button>
      <p class="fbNote">The form needs a free GitHub account. Please don't attach patient files or names: a screenshot or photo of the print is enough.</p>
    </div></div>`;
  const done = () => { m.remove(); document.removeEventListener('keydown', key, true); };
  const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(); } };
  m.onclick = (e) => {
    const b = e.target.closest('.fbOpt');
    if (b) { window.open(`${REPO}/issues/new?template=${b.dataset.t}&version=${encodeURIComponent(version)}`, '_blank'); done(); return; }
    if (e.target.dataset?.a === 'no' || e.target === m) done();
  };
  document.addEventListener('keydown', key, true);
  document.body.appendChild(m);
  setTimeout(() => m.querySelector('.fbOpt').focus(), 0);
}

// Pick one of several options (big buttons with a title and a line of text). Resolves the chosen
// key, or null (Esc, ✕, click outside). options: [{ key, title, text }]
export function askChoice(title, message, options) {
  return new Promise((resolve) => {
    const m = document.createElement('div');
    m.className = 'modal show';
    m.innerHTML = `<div class="dialog askDlg fbDlg"><header><h3></h3><button class="close" data-a="no" title="Close">✕</button></header>
      <div class="form askMsg"><p class="msg"></p></div></div>`;
    m.querySelector('h3').textContent = title;
    const msg = m.querySelector('.msg');
    if (message) msg.textContent = message; else msg.remove();
    const box = m.querySelector('.askMsg');
    for (const o of options) {
      const b = document.createElement('button');
      b.className = 'fbOpt'; b.dataset.k = o.key;
      b.innerHTML = '<b></b><span></span>';
      b.querySelector('b').textContent = o.title; b.querySelector('span').textContent = o.text || '';
      box.appendChild(b);
    }
    const done = (v) => { m.remove(); document.removeEventListener('keydown', key, true); resolve(v); };
    const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(null); } };
    m.onclick = (e) => {
      const b = e.target.closest('.fbOpt');
      if (b) done(b.dataset.k);
      else if (e.target.dataset?.a === 'no' || e.target === m) done(null);
    };
    document.addEventListener('keydown', key, true);
    document.body.appendChild(m);
    setTimeout(() => m.querySelector('.fbOpt').focus(), 0);
  });
}

// ---- updates ----
// Asks GitHub for the newest release. Sends nothing but the request itself.
const newer = (a, b) => { // is version a newer than b?
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
};
export async function latestRelease() {
  const r = await fetch('https://api.github.com/repos/SreehariSiju/ArchNest/releases/latest', { headers: { Accept: 'application/vnd.github+json' } });
  if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
  const j = await r.json();
  return { version: String(j.tag_name || '').replace(/^v/, ''), url: j.html_url, notes: j.body || '' };
}
// first lines of the release notes, without markdown symbols, starting at the "what's new" part when there is one
function noteLines(rel) {
  let notes = rel.notes;
  const at = notes.search(/^#+ .*new/im); if (at >= 0) notes = notes.slice(at);
  return notes.split(/\r?\n/).map((l) => l.replace(/[#*`>]/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').trim()).filter(Boolean).slice(0, 8).join('\n');
}
// The installed Windows app downloads the new installer itself and installs it on "Restart and update".
// A portable copy, Linux, or the page in a browser can only point to the download page.
const updater = () => (window.archnest && window.archnest.update) || null;
let readyVersion = null, downloading = null;
function download(rel) {
  if (readyVersion === rel.version) return Promise.resolve(true);
  if (!downloading) downloading = updater().download(rel.version).then(() => { readyVersion = rel.version; return true; }).finally(() => { downloading = null; });
  return downloading;
}
export async function offerInstall(rel, current) {
  const go = await askConfirm(`ArchNest ${rel.version} is downloaded and ready (you have ${current}).\n\n${noteLines(rel)}\n\nArchNest closes, updates and opens again in a few seconds. Your builds, settings, resins and dead zones are kept.`,
    { title: 'Update ready', ok: 'Restart and update', cancel: 'Later' });
  if (!go) return;
  try { await updater().install(); } catch (e) { showAlert(`Could not start the update (${e.message}).`, { title: 'Update' }); }
}
// quiet = the automatic check in the background: never shows a message, only calls onState
// onState({ version, mode: 'downloading' | 'ready' | 'page', rel })
export async function checkForUpdates(current, quiet = false, onState = () => {}) {
  let rel;
  try { rel = await latestRelease(); } catch (e) {
    if (!quiet) showAlert(`Could not check for updates (${e.message}). Check your internet connection, or look at the Releases page on GitHub.`, { title: 'Check for updates' });
    return null;
  }
  if (!rel.version || !newer(rel.version, current)) { if (!quiet) showAlert(`You have the latest version (${current}).`, { title: 'ArchNest is up to date' }); return rel; }
  let can = false;
  try { can = !!updater() && (await updater().info()).canInstall; } catch { can = false; }
  if (can) {
    if (readyVersion !== rel.version) onState({ version: rel.version, mode: 'downloading', rel });
    try {
      await download(rel);
      onState({ version: rel.version, mode: 'ready', rel });
      if (!quiet) await offerInstall(rel, current);
      return rel;
    } catch (e) {
      if (!quiet) showAlert(`Could not download the update (${e.message}). You can get it from the Releases page on GitHub.`, { title: 'Update' });
    }
  }
  onState({ version: rel.version, mode: 'page', rel });
  if (!quiet) {
    const go = await askConfirm(`ArchNest ${rel.version} is out (you have ${current}).\n\n${noteLines(rel)}\n\nDownload the installer from the release page and run it. Your settings, resins and dead zones are kept.`,
      { title: 'Update available', ok: 'Open download page', cancel: 'Later' });
    if (go) window.open(rel.url, '_blank');
  }
  return rel;
}
