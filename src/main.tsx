import { createRoot } from 'react-dom/client';
import './styles.css';
import App, { PopoutApp } from './ui/shell/App';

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
  root.render(<PopoutApp type={pop} symbol={q.get('symbol') ?? 'BINANCEF:BTCUSDT'} settings={settings} />);
} else root.render(<App />);
