/** Minimal typed event emitter used across data and engine layers. */
export type Listener<T> = (v: T) => void;

export class Emitter<Events extends Record<string, any>> {
  private map = new Map<keyof Events, Set<Listener<any>>>();

  on<K extends keyof Events>(k: K, fn: Listener<Events[K]>): () => void {
    let s = this.map.get(k);
    if (!s) this.map.set(k, (s = new Set()));
    s.add(fn);
    return () => s!.delete(fn);
  }

  emit<K extends keyof Events>(k: K, v: Events[K]) {
    const s = this.map.get(k);
    if (!s) return;
    for (const fn of s) {
      try {
        fn(v);
      } catch (e) {
        console.error('[emitter]', String(k), e);
      }
    }
  }

  clear() {
    this.map.clear();
  }
}

/** A tiny version counter that UI panels poll on animation frames. */
export class Version {
  v = 0;
  bump() {
    this.v++;
  }
}
