import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'glisse/styles.css';
import './index.css';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import { initChatStore } from './lib/chatStore';
import { adoptNewLook } from './lib/look';

document.title = 'KrytoCode';
adoptNewLook(localStorage);
// The window buttons sit on the other side on a Mac.
if (window.krytocode?.window && navigator.userAgent.includes('Mac OS X')) document.documentElement.dataset.os = 'mac';
// Saved chats come from disk, so load them before the first render.
void initChatStore().finally(() => createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
));
