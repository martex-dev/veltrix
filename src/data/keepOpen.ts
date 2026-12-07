/**
 * Keeps market data running for instruments that something is WAITING on although no panel shows
 * them: open paper positions, working paper orders and alerts. Sessions otherwise close 30 s after
 * their last panel, and a simulated stop-loss would silently stop working when the workspace changes.
 */
import { every } from '../core/clock';
import { isGuestWindow } from '../core/shared';
import { sessions } from './session';

export interface SessionSource {
  acquire(id: string): Promise<unknown>;
  release(id: string): void;
}

export class SessionKeeper {
  private held = new Set<string>();
  private pending = new Set<string>();
  private retryAt = new Map<string, number>();
  private want = new Set<string>();
  constructor(
    private src: SessionSource,
    private now: () => number = () => Date.now(),
  ) {}

  get ids() {
    return [...this.held];
  }

  sync(want: Set<string>) {
    this.want = want;
    for (const id of [...this.held])
      if (!want.has(id)) {
        this.held.delete(id);
        this.src.release(id);
      }
    for (const id of want) {
      if (this.held.has(id) || this.pending.has(id) || (this.retryAt.get(id) ?? 0) > this.now()) continue;
      this.pending.add(id);
      this.src
        .acquire(id)
        .then(() => {
          if (this.want.has(id)) this.held.add(id);
          else this.src.release(id); // no longer wanted by the time it connected
        })
        .catch(() => void this.retryAt.set(id, this.now() + 60_000))
        .finally(() => this.pending.delete(id));
    }
  }
}

const wanted: (() => Iterable<string>)[] = [];
let keeper: SessionKeeper | null = null;

/** register a source of instrument ids that must stay connected (checked every 2 s) */
export function keepOpen(ids: () => Iterable<string>) {
  if (isGuestWindow()) return; // the main window keeps them
  wanted.push(ids);
  if (keeper) return;
  const k = (keeper = new SessionKeeper(sessions));
  every(() => {
    const want = new Set<string>();
    for (const f of wanted) for (const id of f()) if (!id.startsWith('REPLAY:')) want.add(id);
    k.sync(want);
  }, 2000);
}
