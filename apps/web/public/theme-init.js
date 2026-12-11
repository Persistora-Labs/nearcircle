// Applies the saved or system theme before first paint (external file so CSP can forbid inline scripts).
(function () {
  try {
    var pref = localStorage.getItem('nc.theme');
    var dark = pref ? pref === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.classList.toggle('dark', dark);
  } catch (e) {
    /* storage blocked: fall back to light */
  }
})();
