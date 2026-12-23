import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/plus-jakarta-sans';
import '@fontsource/michroma';
import '@fontsource-variable/schibsted-grotesk';
import '@fontsource/jetbrains-mono';
import '@fontsource/jetbrains-mono/500.css';
import 'glisse/styles.css';
import './index.css';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import { initChatStore } from './lib/chatStore';
import { adoptNewLook } from './lib/look';

document.title = 'KrytoCode';
adoptNewLook(localStorage);
// Saved chats come from disk, so load them before the first render.
void initChatStore().finally(() => createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
));
