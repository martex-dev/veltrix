import { useEffect, useRef, useState, useCallback, useContext } from 'react';
import { PanelCtx, drawGap, recordDraw } from './renderStats';
import { recentCandles } from '../data/candleCache';
import type { Candle } from '../core/types';
import { sessions, type MarketSession } from '../data/session';
import { useWS } from '../workspace/store';

/** acquire a shared MarketSession for an instrument id (ref-counted) */
export function useSession(id: string | null | undefined): { s: MarketSession | null; err: string } {
  const [s, setS] = useState<MarketSession | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!id) return;
    let alive = true;
    let held = false; // exactly one release per successful acquire
    setS(null);
    setErr('');
    if (id.startsWith('REPLAY:')) {
      const r = sessions.get(id);
      if (r) setS(r);
      else setErr('replay session not loaded — open REPLAY to load one');
      return;
    }
    sessions
      .acquire(id)
      .then((ses) => {
        if (alive) ((held = true), setS(ses));
        else sessions.release(id);
      })
      .catch((e) => alive && setErr(String(e?.message ?? e)));
    return () => {
      alive = false;
      if (held) sessions.release(id);
    };
  }, [id]);
  return { s, err };
}

/**
 * Animation loop that calls `draw` at most `fps` times/second, but only when
 * `dirty()` reports a change (or the loop was poked). Keeps the UI cheap
 * when markets are quiet and bounded when they are not.
 */
export function useRaf(draw: () => void, dirty: () => boolean, fps = 30) {
  const dref = useRef(draw);
  const dirtyRef = useRef(dirty);
  dref.current = draw;
  dirtyRef.current = dirty;
  const poke = useRef(true);
  const panel = useContext(PanelCtx);
  useEffect(() => {
    let raf = 0,
      last = 0,
      cost = 0; // smoothed draw time, ms
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      // data-driven redraws keep to a share of the thread; user input (a poke) is drawn at full rate
      if (t - last < (poke.current ? 1000 / fps : drawGap(fps, cost))) return;
      if (poke.current || dirtyRef.current()) {
        poke.current = false;
        last = t;
        const t0 = performance.now();
        try {
          dref.current();
        } catch (e) {
          console.error('[draw]', e);
        }
        const ms = performance.now() - t0;
        cost = cost ? cost * 0.8 + ms * 0.2 : ms;
        recordDraw(panel, ms);
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [fps, panel]);
  return useCallback(() => {
    poke.current = true;
  }, []);
}

export interface CanvasInfo {
  ctx: CanvasRenderingContext2D;
  w: number;
  h: number;
  dpr: number;
}

/** DPR-aware canvas sizing; returns a getter for the current 2D context + CSS size */
export function useCanvas(onResize?: () => void) {
  // callback ref: works even when the canvas mounts after the component (e.g. after a loading state)
  const [el, setEl] = useState<HTMLCanvasElement | null>(null);
  const info = useRef<CanvasInfo | null>(null);
  const cb = useRef(onResize);
  cb.current = onResize;
  const ref = useCallback((c: HTMLCanvasElement | null) => setEl(c), []);
  useEffect(() => {
    if (!el) {
      info.current = null;
      return;
    }
    const c = el;
    const host = c.parentElement!;
    const ro = new ResizeObserver(() => {
      const r = host.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(1, Math.floor(r.width)),
        h = Math.max(1, Math.floor(r.height));
      c.width = Math.floor(w * dpr);
      c.height = Math.floor(h * dpr);
      c.style.width = w + 'px';
      c.style.height = h + 'px';
      const ctx = c.getContext('2d', { alpha: false })!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // an opaque canvas is black until something is drawn
      ctx.fillStyle = '#121417';
      ctx.fillRect(0, 0, w, h);
      info.current = { ctx, w, h, dpr };
      cb.current?.();
    });
    ro.observe(host);
    return () => ro.disconnect();
  }, [el]);
  return { ref, get: () => info.current };
}

export function useInterval(fn: () => void, ms: number, deps: any[] = []) {
  const f = useRef(fn);
  f.current = fn;
  useEffect(() => {
    f.current();
    const t = setInterval(() => f.current(), ms);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ms, ...deps]);
}

/** redraw when another panel of the link group moves its crosshair */
export function useLinkedCrosshair(group: number, self: string, poke: () => void) {
  useEffect(() => {
    if (!group) return;
    return useWS.subscribe((s, o) => {
      const c = s.crosshair[group];
      if (c !== o.crosshair[group] && (!c || c.src !== self)) poke();
    });
  }, [group, self, poke]);
}

/**
 * Bar size shared within a link group: a change here goes to the other panels that sync, theirs is
 * adopted here. `frame` is null while this panel shows bars that have no time (ticks, range…).
 */
export function useFrameSync(link: number, on: boolean, frame: string | null, adopt: (f: string) => void) {
  const shared = useWS((s) => (link ? s.frames[link] : undefined));
  const last = useRef(frame);
  useEffect(() => {
    const own = frame !== last.current;
    last.current = frame;
    if (!on || !link) return;
    if (own || !shared) {
      if (frame) useWS.getState().setFrame(link, frame);
    } else if (shared !== frame) adopt(shared);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [link, on, frame, shared]);
}

/** recent candles of an instrument, refreshed every half minute (id null: none); `v` counts the refreshes */
export function useCandles(id: string | null, interval: string, count: number, onData: () => void) {
  const ref = useRef<{ c: Candle[]; v: number; key: string; err: string }>({ c: [], v: 0, key: '', err: '' });
  const cb = useRef(onData);
  cb.current = onData;
  const key = id && !id.startsWith('REPLAY:') ? `${id}|${interval}` : '';
  if (ref.current.key !== key) ref.current = { c: [], v: ref.current.v + 1, key, err: '' };
  useEffect(() => {
    if (!key || !id || !(count > 0)) return;
    let alive = true;
    const load = () =>
      recentCandles(id, interval, count)
        .then((c) => {
          if (!alive || ref.current.key !== key) return;
          ref.current = { c, v: ref.current.v + 1, key, err: '' };
          cb.current();
        })
        .catch((e) => {
          if (alive && ref.current.key === key) ((ref.current.err = String(e?.message ?? e)), cb.current());
        });
    void load();
    const tm = setInterval(() => void load(), 31_000);
    return () => {
      alive = false;
      clearInterval(tm);
    };
  }, [key, id, interval, count]);
  return ref;
}

/** re-render the component at a fixed rate while `obj.version` changes */
export function useVersion(getV: () => number, ms = 250) {
  const [, setN] = useState(0);
  const last = useRef(-1);
  const g = useRef(getV);
  g.current = getV; // always read through the latest closure
  useEffect(() => {
    const t = setInterval(() => {
      const v = g.current();
      if (v !== last.current) {
        last.current = v;
        setN((n) => n + 1);
      }
    }, ms);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ms]);
}

export function useAsync<T>(fn: () => Promise<T>, deps: any[], refreshMs = 0): { data: T | null; err: string; loading: boolean; reload: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(true);
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    fn()
      .then((d) => {
        if (alive) {
          setData(d);
          setErr('');
        }
      })
      .catch((e) => alive && setErr(String(e?.message ?? e)))
      .finally(() => alive && setLoading(false));
    let t: any;
    if (refreshMs) t = setInterval(() => setN((x) => x + 1), refreshMs);
    return () => {
      alive = false;
      clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n]);
  return { data, err, loading, reload: () => setN((x) => x + 1) };
}

/** persist a per-panel setting with a default */
export function useSetting<T>(settings: Record<string, any>, update: (p: Record<string, any>) => void, key: string, def: T): [T, (v: T) => void] {
  const v = (settings[key] ?? def) as T;
  return [v, (nv: T) => update({ [key]: nv })];
}
