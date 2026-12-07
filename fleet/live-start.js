// The phone test version: the driver app on real GPS, with the manager's app a tap away.
window.Fleet.mountDriver(document.getElementById('app'), { live: true });
(() => {
  const overlay = document.getElementById('mgr-overlay');
  let mounted = false;
  window.addEventListener('fleet-show-manager', () => {
    if (!mounted) { window.Fleet.mountManager(document.getElementById('mgr-app'), { live: true }); mounted = true; }
    overlay.hidden = false;
    window.scrollTo(0, 0);
  });
  document.getElementById('mgr-close').addEventListener('click', () => { overlay.hidden = true; });
})();
