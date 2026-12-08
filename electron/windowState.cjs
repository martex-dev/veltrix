/** Remembers where the main window was. A window that would open outside every screen is ignored. */
const { app, screen } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const file = () => path.join(app.getPath('userData'), 'window.json');

function load() {
  try {
    const s = JSON.parse(fs.readFileSync(file(), 'utf8'));
    if (![s.x, s.y, s.width, s.height].every(Number.isFinite) || s.width < 400 || s.height < 300) return {};
    const seen = screen.getAllDisplays().some(({ workArea: a }) => s.x < a.x + a.width - 80 && s.x + s.width > a.x + 80 && s.y >= a.y - 10 && s.y < a.y + a.height - 40);
    return seen ? s : { maximized: !!s.maximized };
  } catch {
    return {};
  }
}

function track(win) {
  win.on('close', () => {
    try {
      fs.writeFileSync(file(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() }));
    } catch {
      /* not worth an error */
    }
  });
}

module.exports = { load, track };
