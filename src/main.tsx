import { createRoot } from 'react-dom/client';
import './styles.css';
import App, { PopoutApp } from './ui/shell/App';
import { isGuestWindow, watchHost } from './core/shared';

const q = new URLSearchParams(location.search);
const pop = q.get('popout');
const root = createRoot(document.getElementById('root')!);
if (pop) {
  let settings = {};
  try {
    settings = JSON.parse(decodeURIComponent(escape(atob(q.get('settings') ?? ''))));
  } catch {
    /* default settings */
  }
  root.render(<PopoutApp type={pop} symbol={q.get('symbol') ?? 'BINANCEF:BTCUSDT'} settings={settings} shared={isGuestWindow()} />);
  // a pop-out borrows the main window's sessions: unmount on close so every listener and session ref is released there
  window.addEventListener('pagehide', () => root.unmount());
  // main window reloaded (new sessions) or closed (its sockets are gone) → reload; falls back to own connections
  watchHost(() => {
    root.unmount();
    location.reload();
  });
} else root.render(<App />);
