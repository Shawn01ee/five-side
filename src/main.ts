import './styles/main.css';
import { bootstrap } from './application/CompositionRoot';

try {
  const game = bootstrap(window, document);
  // Exposed for manual debugging in the browser console only.
  (window as unknown as { fiveSide?: unknown }).fiveSide = game;
} catch (error) {
  const message = document.createElement('div');
  message.style.cssText =
    'position:fixed;inset:0;display:flex;align-items:center;justify-content:center;color:#f2efe6;font:16px system-ui;padding:24px;text-align:center';
  message.textContent = `FIVE SIDE could not start: ${error instanceof Error ? error.message : String(error)}. A browser with WebGL 2 is required.`;
  document.body.append(message);
  console.error(error);
}
