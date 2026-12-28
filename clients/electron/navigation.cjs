// Electron 45 sends only the event for will-frame-navigate. The other events
// also expose deprecated positional arguments on older releases.
function guardNavigation(contents, origin) {
  function check(event, legacyUrl, _inPlace, legacyMainFrame) {
    const target = event.url ?? (typeof legacyUrl === 'string' ? legacyUrl : legacyUrl?.url);
    const mainFrame = event.isMainFrame ?? legacyUrl?.isMainFrame ?? legacyMainFrame;
    try {
      const url = new URL(target);
      if (mainFrame !== false && url.protocol === 'http:' && url.origin === origin &&
          !url.username && !url.password) return;
    } catch { /* Missing or malformed destinations are blocked. */ }
    event.preventDefault();
  }
  for (const name of ['will-navigate', 'will-redirect', 'will-frame-navigate']) {
    contents.on(name, check);
  }
}

module.exports = {guardNavigation};
