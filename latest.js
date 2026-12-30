// Points the download links at the newest release. Without it (offline, blocked, rate limited) they keep the version they were written with.
fetch('https://api.github.com/repos/SreehariSiju/ArchNest/releases/latest').then((r) => (r.ok ? r.json() : Promise.reject(r.status))).then((rel) => {
  const kinds = { setup: /-Setup-.*\.exe$/, portable: /-Portable-.*\.exe$/, appimage: /\.AppImage$/, tar: /\.tar\.gz$/ };
  for (const a of document.querySelectorAll('[data-get]')) {
    const file = rel.assets.find((f) => kinds[a.dataset.get].test(f.name));
    if (file) a.href = file.browser_download_url;
  }
  document.querySelector('[data-version]').textContent = rel.tag_name.replace(/^v/, '');
}).catch(() => {});
