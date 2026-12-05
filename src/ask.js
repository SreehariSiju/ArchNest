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
// opts: { title, ok, cancel, danger }
export function askConfirm(message, opts = {}) {
  return new Promise((resolve) => {
    const m = document.createElement('div');
    m.className = 'modal show';
    m.innerHTML = `<div class="dialog askDlg"><header><h3></h3></header>
      <div class="form askMsg"></div>
      <footer><span style="flex:1"></span>${opts.alert ? '' : '<button data-a="no"></button>'}<button data-a="ok" class="primary"></button></footer></div>`;
    const h = m.querySelector('h3');
    if (opts.title) h.textContent = opts.title; else h.parentElement.remove();
    m.querySelector('.askMsg').textContent = message;
    const ok = m.querySelector('[data-a="ok"]');
    ok.textContent = opts.ok || 'OK';
    if (opts.danger) ok.classList.add('danger');
    const no = m.querySelector('[data-a="no"]');
    if (no) no.textContent = opts.cancel || 'Cancel';
    const prevFocus = document.activeElement;
    const done = (v) => { m.remove(); document.removeEventListener('keydown', key, true); if (prevFocus && prevFocus.focus) prevFocus.focus(); resolve(v); };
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
