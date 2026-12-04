import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/plus-jakarta-sans';
import '@fontsource/michroma';
import 'glisse/styles.css';
import './index.css';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';

document.title = 'KrytoCode';
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
