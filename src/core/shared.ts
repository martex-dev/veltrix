/**
 * Cross-window singletons.
 *
 * Pop-out panel windows are opened by the main window from the same origin, so
 * they can reach the main window's objects through `window.opener`. Reusing the
 * main window's SessionManager means every window shares ONE data connection per
 * instrument (one WebSocket, one order book, one trade store), plus one paper
 * account and one provenance registry.
 *
 * Rules that keep this safe:
 * - Only names the HOST already created are shared. A guest never writes its own
 *   objects into the host registry (they would die with the guest's realm).
 * - Guests unmount their React tree on `pagehide`, which runs every effect
 *   cleanup → listeners are removed and session refs released in the host.
 * - If the host reloads or closes, guests reload (see `watchHost`); after a host
 *   close they fall back to their own connections.
 */
const KEY = '__veltrixShared';

type Registry = Record<string, unknown>;
const localOnly: Registry = {};

function ownRegistry(): Registry {
  if (typeof window === 'undefined') return localOnly;
  const w = window as unknown as Record<string, Registry>;
  return (w[KEY] ??= {});
}

function hostRegistry(): Registry | null {
  if (typeof window === 'undefined') return null;
  try {
    const op = window.opener as (Window & Record<string, Registry>) | null;
    if (op && !op.closed && op.location.origin === location.origin && op[KEY]) return op[KEY];
  } catch {
    /* cross-origin opener or no access */
  }
  return null;
}

const host = hostRegistry();

/** true when this window is a guest using the main window's shared instances */
export const isGuestWindow = (): boolean => host !== null;

/**
 * Return the host window's instance of `name` when there is one, else create it
 * here (and expose it to this window's own guests).
 */
export function shared<T>(name: string, make: () => T): { value: T; owned: boolean } {
  if (host && name in host) return { value: host[name] as T, owned: false };
  const reg = ownRegistry();
  if (!(name in reg)) reg[name] = make();
  return { value: reg[name] as T, owned: true };
}

/** guests: reload when the host window reloads (new registry) or closes */
export function watchHost(onLost: () => void, everyMs = 1500) {
  if (!host) return () => {};
  const op = window.opener as (Window & Record<string, Registry>) | null;
  const t = setInterval(() => {
    let lost = false;
    try {
      lost = !op || op.closed || op[KEY] !== host;
    } catch {
      lost = true;
    }
    if (lost) {
      clearInterval(t);
      onLost();
    }
  }, everyMs);
  return () => clearInterval(t);
}
