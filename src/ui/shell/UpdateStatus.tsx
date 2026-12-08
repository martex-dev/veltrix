/** Version and updates in the status bar (desktop app only). */
import { useEffect, useState } from 'react';
import { desktop, updateText, type UpdateState } from '../../core/desktop';

export function UpdateStatus() {
  const [s, setS] = useState<UpdateState | null>(null);
  useEffect(() => {
    if (!desktop) return;
    let alive = true;
    const off = desktop.onUpdate((x) => alive && setS(x));
    void desktop.updateState().then((x) => alive && x && setS((now) => now ?? x));
    return () => {
      alive = false;
      off();
    };
  }, []);
  if (!desktop || !s) return null;
  const { text, title, act } = updateText(s);
  return (
    <button className={'update' + (act === 'install' ? ' ready' : '')} title={title} disabled={!act} onClick={() => void (act === 'install' ? desktop!.installUpdate() : desktop!.checkForUpdate())}>
      {text}
    </button>
  );
}
