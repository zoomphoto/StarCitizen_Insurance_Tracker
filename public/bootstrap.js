(function () {
  try {
    var saved = localStorage.getItem('hangar_ledger_theme');
    if (saved !== 'light') {
      document.documentElement.classList.add('dark');
    }
    var redirect = sessionStorage.getItem('hangar_ledger_spa_redirect');
    if (redirect) {
      sessionStorage.removeItem('hangar_ledger_spa_redirect');
      if (redirect.charAt(0) === '/' && redirect.charAt(1) !== '/') {
        var base = window.location.pathname.replace(/\/$/, '');
        window.history.replaceState(null, '', base + redirect);
      }
    }
  } catch {
    // Ignore storage/history errors in restricted browser contexts
  }
})();
