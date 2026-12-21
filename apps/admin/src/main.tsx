import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'driver.js/dist/driver.css';
import 'react-day-picker/style.css';
import { App } from './App';
import './lib/theme';
import './styles.css';

const rootElement = document.getElementById('root');

if (!rootElement) {
  throw new Error('No se encontró el elemento #root');
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((error: unknown) => {
      console.warn('No se pudo registrar el service worker:', error);
    });
  });
}
