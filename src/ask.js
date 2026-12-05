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
