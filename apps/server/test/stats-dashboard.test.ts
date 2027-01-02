import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { STATS_DASHBOARD_HTML } from '../src/stats-dashboard';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface FakeSummary {
  since: string;
  days: number;
  players: number;
  newPlayers: number;
  modes: unknown[];
  hands: unknown[];
  soloOutcomes: unknown[];
  daily: unknown[];
  countries: unknown[];
  cities: unknown[];
  platforms: unknown[];
  faan: unknown[];
  patterns: unknown[];
  botMixes: unknown[];
  tutorials: unknown[];
  funnel?: unknown;
}

function makeSummary(days: number, players: number): FakeSummary {
  const since = new Date(Date.UTC(2026, 11, 31) - days * 86_400_000).toISOString().slice(0, 10);
  return {
    since,
    days,
    players,
    newPlayers: players,
    modes: [],
    hands: [],
    soloOutcomes: [],
    daily: [],
    countries: [],
    cities: [],
    platforms: [],
    faan: [],
    patterns: [],
    botMixes: [],
    tutorials: [],
  };
}

interface FakeButton {
  days: string;
  pressed: boolean;
  onclick: (() => void) | null;
  getAttribute(name: string): string | null;
}

interface FakeElement {
  className: string;
  textContent: string;
  innerHTML: string;
  style: Record<string, string>;
  children: FakeElement[];
  setAttribute(name: string, value: string): void;
  appendChild(child: FakeElement): FakeElement;
  replaceChildren(...nodes: FakeElement[]): void;
  querySelector(selector: string): FakeElement | null;
  querySelectorAll(selector: string): FakeButton[];
}

interface FetchCall {
  url: string;
  signal: AbortSignal | undefined;
  deferred: Deferred<{ ok: boolean; status: number; json: () => Promise<FakeSummary> }>;
}

function extractDashboardScript(): string {
  const match = STATS_DASHBOARD_HTML.match(/<script>([\s\S]*?)<\/script>/);
  if (!match?.[1]) {
    throw new Error('Could not find inline script in STATS_DASHBOARD_HTML');
  }
  return match[1];
}

function mountDashboard() {
  const calls: FetchCall[] = [];
  let buttons: FakeButton[] = [];
  let replacedError: FakeElement | null = null;
  let renderedHtml = '';
  const grid: FakeElement = createElement('section');

  function createElement(_tag: string): FakeElement {
    const el: FakeElement = {
      className: '',
      textContent: '',
      innerHTML: '',
      style: {},
      children: [],
      setAttribute() {},
      appendChild(child) {
        el.children.push(child);
        return child;
      },
      replaceChildren(...nodes) {
        el.children = nodes;
        replacedError = nodes[0] ?? null;
      },
      querySelector(selector) {
        return selector === '.grid' ? grid : null;
      },
      querySelectorAll(selector) {
        if (selector === '[data-days]') return buttons;
        return [];
      },
    };
    return el;
  }

  function parseDayButtons(html: string): FakeButton[] {
    const parsed: FakeButton[] = [];
    const re = /data-days="(\d+)" aria-pressed="(true|false)"/g;
    let m: RegExpExecArray | null = re.exec(html);
    while (m !== null) {
      const days = m[1]!;
      const pressed = m[2] === 'true';
      parsed.push({
        days,
        pressed,
        onclick: null,
        getAttribute(name) {
          return name === 'data-days' ? days : null;
        },
      });
      m = re.exec(html);
    }
    return parsed;
  }

  const app = createElement('main');
  Object.defineProperty(app, 'innerHTML', {
    get: () => renderedHtml,
    set: (html: string) => {
      renderedHtml = html;
      replacedError = null;
      buttons = parseDayButtons(html);
    },
  });

  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    const deferred = createDeferred<{
      ok: boolean;
      status: number;
      json: () => Promise<FakeSummary>;
    }>();
    calls.push({ url, signal: init?.signal ?? undefined, deferred });
    return deferred.promise;
  });

  const context = {
    document: {
      getElementById: (id: string) => (id === 'app' ? app : null),
      createElement,
      createTextNode: (text: string) => createElement(text),
    },
    window: {
      addEventListener: () => {},
    },
    fetch: fetchMock,
    AbortController,
    Intl,
    setTimeout,
    clearTimeout,
    console,
  };

  runInNewContext(extractDashboardScript(), context);

  return {
    calls,
    getHtml: () => renderedHtml,
    getError: () => replacedError,
    getDayButtons: () => buttons,
    clickDays(days: number) {
      const btn = buttons.find((b) => Number(b.days) === days);
      if (!btn?.onclick) throw new Error(`Missing button handler for ${days}d`);
      btn.onclick();
    },
  };
}

async function flushPromises(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe('STATS_DASHBOARD_HTML window-selector fetch race', () => {
  it('aborts superseded window fetches and ignores out-of-order responses', async () => {
    const dash = mountDashboard();
    expect(dash.calls).toHaveLength(1);
    expect(dash.calls[0]?.url).toBe('/stats/summary?days=30');
    expect(dash.calls[0]?.signal).toBeInstanceOf(AbortSignal);

    // Resolve initial 30d load so the 7d / 30d / 90d / 1y buttons render.
    dash.calls[0]?.deferred.resolve({
      ok: true,
      status: 200,
      json: async () => makeSummary(30, 300),
    });
    await flushPromises();
    expect(dash.getHtml()).toContain('since 2026-12-01');
    expect(dash.getDayButtons().map((b) => b.days)).toEqual(['7', '30', '90', '365']);

    // Switch rapidly: 7d (slow) -> 90d (fast) -> 1y (fastest).
    dash.clickDays(7);
    dash.clickDays(90);
    dash.clickDays(365);
    expect(dash.calls).toHaveLength(4);
    expect(dash.calls[1]?.url).toBe('/stats/summary?days=7');
    expect(dash.calls[1]?.signal?.aborted).toBe(true);
    expect(dash.calls[2]?.url).toBe('/stats/summary?days=90');
    expect(dash.calls[2]?.signal?.aborted).toBe(true);
    expect(dash.calls[3]?.url).toBe('/stats/summary?days=365');
    expect(dash.calls[3]?.signal?.aborted).toBe(false);

    // Active 1y response renders first.
    dash.calls[3]?.deferred.resolve({
      ok: true,
      status: 200,
      json: async () => makeSummary(365, 1234),
    });
    await flushPromises();
    expect(dash.getHtml()).toContain('1,234');
    expect(dash.getDayButtons().find((b) => b.days === '365')?.pressed).toBe(true);

    // Stale 7d and 90d responses arrive out-of-order even when fetch ignores abort.
    dash.calls[1]?.deferred.resolve({
      ok: true,
      status: 200,
      json: async () => makeSummary(7, 77),
    });
    dash.calls[2]?.deferred.resolve({
      ok: true,
      status: 200,
      json: async () => makeSummary(90, 999),
    });
    await flushPromises();

    expect(dash.getHtml()).toContain('1,234');
    expect(dash.getHtml()).not.toContain('>77<');
    expect(dash.getHtml()).not.toContain('>999<');
    expect(dash.getDayButtons().find((b) => b.days === '365')?.pressed).toBe(true);
    expect(dash.getError()).toBeNull();
  });

  it('ignores AbortError and rejections from superseded requests, while surfacing active errors', async () => {
    const dash = mountDashboard();
    dash.calls[0]?.deferred.resolve({
      ok: true,
      status: 200,
      json: async () => makeSummary(30, 300),
    });
    await flushPromises();

    dash.clickDays(7);
    dash.clickDays(90);

    const abortErr = new Error('The operation was aborted.');
    abortErr.name = 'AbortError';
    dash.calls[1]?.deferred.reject(abortErr);
    await flushPromises();
    expect(dash.getError()).toBeNull();

    dash.calls[2]?.deferred.resolve({
      ok: true,
      status: 200,
      json: async () => makeSummary(90, 900),
    });
    await flushPromises();
    expect(dash.getHtml()).toContain('900');

    // A genuine error on the active request still surfaces.
    dash.clickDays(7);
    dash.calls[3]?.deferred.resolve({
      ok: false,
      status: 503,
      json: async () => makeSummary(7, 0),
    });
    await flushPromises();
    expect(dash.getError()?.className).toBe('err');
    expect(dash.getError()?.textContent).toBe('Summary failed (503).');
  });

  it('shows where players leave, or that the table is missing', async () => {
    const show = async (funnel: unknown) => {
      const dash = mountDashboard();
      dash.calls[0]?.deferred.resolve({
        ok: true,
        status: 200,
        json: async () => ({ ...makeSummary(30, 10), funnel }),
      });
      await flushPromises();
      return dash
        .getHtml()
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ');
    };
    const step = (name: string, players: number) => ({
      step: name,
      players,
      solo: players,
      online: 0,
    });
    const html = await show({
      since: '2027-01-02',
      steps: [
        { step: 'visit', players: 10, solo: null, online: null },
        step('table', 8),
        step('deal', 7),
        step('discard', 3),
        step('hand', 1),
      ],
      lessons: 2,
      filteredVisitors: 45,
    });
    expect(html).toContain('Were dealt a hand 7 70% 4 7 0');
    expect(html).toContain('Finished a hand 1 10% – 1 0');
    expect(html).toContain('Since 2027-01-02.');
    expect(html).toContain('45 automated visitors');
    expect(await show(null)).toContain('migration 0008');
  });
});
