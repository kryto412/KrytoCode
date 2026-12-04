// The page the system browser lands on after sign-in. Self-contained: it is served once, with no network.
// Nothing from the redirect is ever written into it.

const LOGO = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#f3f4f6"/><path d="M11 9v14M22 9l-9 7.500 9 6.500" fill="none" stroke="#0b0c0e" stroke-width="2.800" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const STATES = {
  done: {
    title: 'Signed in',
    heading: 'Signed in to KrytoCode',
    text: 'Go back to the app to keep working.',
    tone: '#8fd0a8',
    mark: '<path d="M7 12.500l3.500 3.500L17 9"/>',
  },
  failed: {
    title: 'Sign-in not finished',
    heading: 'Sign-in didn’t finish',
    text: 'Go back to KrytoCode and try again.',
    tone: '#e5b567',
    mark: '<path d="M12 7v6.500M12 17h.010"/>',
  },
};

export function oauthPage(state: keyof typeof STATES): string {
  const { title, heading, text, tone, mark } = STATES[state];
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · KrytoCode</title>
<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(LOGO)}">
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; margin: 0; }
  body { min-height: 100vh; display: grid; place-items: center; padding: 24px; background: #0b0c0e; color: #f3f4f6;
    font: 15px/1.55 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif; -webkit-font-smoothing: antialiased; }
  main { width: 100%; max-width: 420px; padding: 40px 32px 28px; text-align: center; background: #151619;
    border: 1px solid #26282e; border-radius: 16px; box-shadow: 0 24px 48px -24px #000; }
  .mark { width: 56px; height: 56px; margin: 0 auto 24px; display: grid; place-items: center; border-radius: 50%;
    color: ${tone}; background: color-mix(in srgb, ${tone} 14%, transparent); }
  .mark svg { width: 32px; height: 32px; fill: none; stroke: currentColor; stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; }
  h1 { font-size: 21px; font-weight: 600; letter-spacing: -0.01em; text-wrap: balance; }
  p { margin-top: 8px; color: #a4a9b4; }
  footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 32px; padding-top: 20px;
    border-top: 1px solid #26282e; font-size: 13px; color: #a4a9b4; }
  .app { display: flex; align-items: center; gap: 8px; color: #f3f4f6; font-weight: 600; }
  .app svg { width: 20px; height: 20px; }
  kbd { font: inherit; font-size: 12px; padding: 1px 6px; border: 1px solid #383b43; border-radius: 5px; color: #f3f4f6; }
  @media (prefers-reduced-motion: no-preference) {
    .mark path { stroke-dasharray: 24; animation: draw 480ms cubic-bezier(0.22, 1, 0.36, 1) 120ms backwards; }
    @keyframes draw { from { stroke-dashoffset: 24; } }
  }
</style>
</head>
<body>
<main>
  <div class="mark"><svg viewBox="0 0 24 24" aria-hidden="true">${mark}</svg></div>
  <h1>${heading}</h1>
  <p>${text}</p>
  <footer><span class="app">${LOGO}KrytoCode</span><span>Close tab: <kbd>Ctrl</kbd> <kbd>W</kbd></span></footer>
</main>
<script>history.replaceState(null, '', location.pathname);</script>
</body>
</html>`;
}
