import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { windowLabel } from './platform';
import { MarkerNote } from './views/MarkerNote';
import './index.css';
import { startLogCapture } from './logs';

startLogCapture();
// The marker label box is its own tiny window: it must not start the timer, syncing and the rest.
const note = windowLabel() === 'marker-note';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {note ? <MarkerNote /> : <App />}
  </StrictMode>,
);
