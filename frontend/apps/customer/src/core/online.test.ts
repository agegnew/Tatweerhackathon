import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type OnlineModule = typeof import('./online');

let win: EventTarget;
let doc: EventTarget & { visibilityState: 'visible' | 'hidden' };
let nav: { onLine: boolean };
let fetchMock: ReturnType<typeof vi.fn>;

async function load(): Promise<OnlineModule> {
  vi.resetModules();
  return import('./online');
}

beforeEach(() => {
  vi.useFakeTimers();
  win = new EventTarget();
  doc = Object.assign(new EventTarget(), { visibilityState: 'visible' as const });
  nav = { onLine: true };
  fetchMock = vi.fn(async () => {
    throw new TypeError('Failed to fetch');
  });
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', doc);
  vi.stubGlobal('navigator', nav);
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('online state', () => {
  it('recovers by itself after a failed request while the device stays online', async () => {
    const m = await load();
    const listener = vi.fn();
    const off = m.subscribeOnline(listener);
    m.reportNetwork(false);
    expect(m.isOnline()).toBe(false);

    await vi.advanceTimersByTimeAsync(5000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('/health/ready');
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ cache: 'no-store' });
    expect(m.isOnline()).toBe(false);

    fetchMock.mockImplementation(async () => new Response('{}', { status: 200 }));
    await vi.advanceTimersByTimeAsync(5000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(m.isOnline()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(2);

    // Reachable again: no more probes.
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    off();
  });

  it('counts any answer (even 503) as reachable', async () => {
    const m = await load();
    const off = m.subscribeOnline(() => undefined);
    fetchMock.mockImplementation(async () => new Response('{}', { status: 503 }));
    m.reportNetwork(false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(m.isOnline()).toBe(true);
    off();
  });

  it('probes at once when the tab becomes visible or focused, not while hidden', async () => {
    const m = await load();
    const off = m.subscribeOnline(() => undefined);
    doc.visibilityState = 'hidden';
    m.reportNetwork(false);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(fetchMock).not.toHaveBeenCalled();

    doc.visibilityState = 'visible';
    doc.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    win.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    off();
  });

  it('stops probing when nobody listens or the device is offline', async () => {
    const m = await load();
    const off = m.subscribeOnline(() => undefined);
    m.reportNetwork(false);
    off();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(fetchMock).not.toHaveBeenCalled();

    const off2 = m.subscribeOnline(() => undefined);
    nav.onLine = false;
    win.dispatchEvent(new Event('offline'));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(fetchMock).not.toHaveBeenCalled();

    // The browser's own `online` event still restores the state.
    nav.onLine = true;
    win.dispatchEvent(new Event('online'));
    expect(m.isOnline()).toBe(true);
    off2();
  });
});
