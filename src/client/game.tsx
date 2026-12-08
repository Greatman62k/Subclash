import './stylesheets';
import './touch-active';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './game/app';
import { startMusic } from './sound';

// Entry point of the expanded game view (game.html). The app itself lives in ./game/.
const rootElement =
  document.getElementById('root') ??
  document.body.appendChild(document.createElement('div'));

// The soundtrack belongs to the expanded game only; it begins on the player's first tap.
startMusic();

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>
);
