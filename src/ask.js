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
