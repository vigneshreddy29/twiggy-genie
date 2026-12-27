// Runs before the page is drawn and decides how it opens. The opening plays once in each browser tab, on the front page only.
// Shared links and the lab open directly. A browser driven by a test program gets the short version, as after a refresh.
(function () {
  var seen = navigator.webdriver === true;
  try { seen = seen || sessionStorage.getItem('twiggy-opened') === '1'; sessionStorage.setItem('twiggy-opened', '1'); }
  catch (e) { var nav = performance.getEntriesByType('navigation')[0]; seen = seen || !nav || nav.type !== 'navigate'; }
  document.documentElement.dataset.opening = location.pathname !== '/' ? 'none' : seen ? 'quiet' : 'full';
})();
