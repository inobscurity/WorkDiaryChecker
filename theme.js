// Dark mode for the screen. Runs in the page head so the page never flashes light first.
// Until the button is used, the page follows the phone or computer's own light/dark setting.
// Printouts always use the light colours (see styles.css).
(() => {
  const KEY = /\/test\//.test(location.pathname) ? 'ewd-checker-test-theme' : 'ewd-checker-theme';
  const root = document.documentElement;
  const media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  const chosen = () => {
    try {
      const v = localStorage.getItem(KEY);
      return v === 'dark' || v === 'light' ? v : null;
    } catch (e) {
      return null;
    }
  };
  const current = () => chosen() || (media && media.matches ? 'dark' : 'light');
  const apply = () => {
    const theme = current();
    root.dataset.theme = theme;
    const button = document.getElementById('theme-toggle');
    if (button) {
      button.textContent = theme === 'dark' ? 'Light mode' : 'Dark mode';
      button.setAttribute('aria-pressed', String(theme === 'dark'));
    }
  };
  apply();
  if (media && media.addEventListener) media.addEventListener('change', apply);
  document.addEventListener('DOMContentLoaded', () => {
    const button = document.getElementById('theme-toggle');
    if (!button) return;
    button.hidden = false;
    button.addEventListener('click', () => {
      try {
        localStorage.setItem(KEY, current() === 'dark' ? 'light' : 'dark');
      } catch (e) {
        root.dataset.theme = current() === 'dark' ? 'light' : 'dark';
      }
      if (chosen()) apply();
      else button.textContent = root.dataset.theme === 'dark' ? 'Light mode' : 'Dark mode';
    });
    apply();
  });
})();
