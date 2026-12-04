// One-shot loopback listener that receives the OAuth redirect on desktop.
import { createServer, type Server } from 'node:http';
import { oauthPage } from './oauthPage.js';

const PORT = 54321; // must match DESKTOP_REDIRECT in src/lib/auth.ts
let server: Server | null = null;

export function waitForOAuthCode(timeout = 180_000): Promise<string> {
  server?.close();
  return new Promise((resolve, reject) => {
    const current = createServer((request, response) => {
      const url = new URL(request.url ?? '/', `http://127.0.0.1:${PORT}`);
      if (url.pathname !== '/auth/callback') return void response.writeHead(404).end();
      const code = url.searchParams.get('code');
      const errDesc = url.searchParams.get('error_description') ?? url.searchParams.get('error');
      // no-store and no-referrer: the address carries the one-time code until the page clears it.
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', connection: 'close' });
      response.end(oauthPage(code ? 'done' : 'failed'));
      finish();
      if (code) resolve(code);
      else reject(new Error(errDesc ?? 'Sign-in was cancelled'));
    });
    const timer = setTimeout(() => {
      finish();
      reject(new Error('Sign-in timed out. Try again and finish in your browser within 3 minutes.'));
    }, timeout);
    const finish = () => {
      clearTimeout(timer);
      current.close();
      if (server === current) server = null;
    };
    current.once('error', (error) => {
      finish();
      reject(new Error(`Cannot listen for the sign-in redirect: ${error.message}`));
    });
    current.listen(PORT, '127.0.0.1');
    server = current;
  });
}
