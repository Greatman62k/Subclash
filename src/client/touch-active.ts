// iOS Safari and WKWebView (the Reddit app) only match :active, which is what
// the button press and squash hang on, once the page has a touch listener.
// An empty passive one is enough. It costs nothing and cancels nothing.
if (typeof document !== 'undefined') {
  document.addEventListener('touchstart', () => {}, { passive: true });
}
