/** The desktop shell's side of the app (electron/preload.cjs); null in a browser. */
export interface UpdateState {
  status: 'off' | 'idle' | 'checking' | 'latest' | 'downloading' | 'ready' | 'error';
  /** the version running */
  current: string;
  /** the version being downloaded or ready to install */
  version: string | null;
  percent: number;
  message: string;
}
export interface Desktop {
  updateState(): Promise<UpdateState | null>;
  checkForUpdate(): Promise<UpdateState | null>;
  installUpdate(): Promise<void>;
  onUpdate(cb: (s: UpdateState) => void): () => void;
}
export const desktop: Desktop | null = (typeof window !== 'undefined' && (window as unknown as { veltrixDesktop?: Desktop }).veltrixDesktop) || null;

/** what the status bar says, and what a click on it does */
export function updateText(s: UpdateState): { text: string; title: string; act: 'check' | 'install' | null } {
  const v = `v${s.current}`;
  switch (s.status) {
    case 'ready':
      return { text: `Restart to update to ${s.version}`, title: `Version ${s.version} is downloaded. It is installed when you close Veltrix, or now with a click.`, act: 'install' };
    case 'downloading':
      return { text: `${v} · downloading ${s.version} ${s.percent}%`, title: 'You can go on working.', act: null };
    case 'checking':
      return { text: `${v} · checking…`, title: 'Looking for a newer version', act: null };
    case 'latest':
      return { text: `${v} · up to date`, title: 'Click to look for a newer version', act: 'check' };
    case 'error':
      return { text: `${v} · update failed`, title: `${s.message} Click to try again.`, act: 'check' };
    case 'idle':
      return { text: v, title: 'Click to look for a newer version', act: 'check' };
    default:
      return { text: v, title: 'This copy was not installed, so it does not update itself.', act: null };
  }
}
