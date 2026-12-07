import { describe, it, expect, vi } from 'vitest';
import { WorkerClock, every, after } from '../src/core/clock';

const rig = () => {
  let t = 0;
  const posts: any[] = [];
  const c = new WorkerClock({ post: (m) => posts.push(m) }, () => t);
  return { c, posts, at: (x: number) => (t = x) };
};

describe('background-safe timers', () => {
  it('repeats on each worker tick and stops when cancelled, even with a tick in flight', () => {
    const { c, posts, at } = rig();
    const fn = vi.fn();
    const cancel = c.every(fn, 100);
    expect(posts).toEqual([{ id: 1, ms: 100, once: false }]);
    at(100), c.tick(1);
    at(200), c.tick(1);
    expect(fn).toHaveBeenCalledTimes(2);
    cancel();
    at(300), c.tick(1);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(posts[1]).toEqual({ id: 1 });
    cancel(); // idempotent
    expect(posts).toHaveLength(2);
  });

  it('ticks queued behind a main-thread stall run once, then normal pace resumes', () => {
    const { c, at } = rig();
    const fn = vi.fn();
    c.every(fn, 100);
    at(5000);
    for (let i = 0; i < 49; i++) c.tick(1);
    expect(fn).toHaveBeenCalledTimes(1);
    at(5095), c.tick(1); // ordinary jitter is not dropped
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('a one-shot runs once; cancelling it first prevents it', () => {
    const { c } = rig();
    const a = vi.fn(),
      b = vi.fn();
    c.after(a, 50);
    c.after(b, 50)();
    c.tick(1), c.tick(1), c.tick(2);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).not.toHaveBeenCalled();
  });

  it('falls back to ordinary timers where there is no worker', () => {
    vi.useFakeTimers();
    const a = vi.fn(),
      b = vi.fn();
    const stop = every(a, 100);
    after(b, 100);
    vi.advanceTimersByTime(350);
    stop();
    vi.advanceTimersByTime(500);
    expect(a).toHaveBeenCalledTimes(3);
    expect(b).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});
