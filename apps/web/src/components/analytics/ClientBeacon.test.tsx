/** @vitest-environment jsdom */
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const boundary = vi.hoisted(() => ({ path: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => boundary.path }));

import { ClientBeacon } from './ClientBeacon';

interface Report {
  viewId: string;
  path: string;
  duration: number;
  scrollDepth: number;
  referrer?: string;
}

const reports: Report[] = [];
let visibility: DocumentVisibilityState;

function show(state: DocumentVisibilityState) {
  visibility = state;
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
}

function shownPages() {
  return [...new Map(reports.map((report) => [report.viewId, report.path])).values()];
}

beforeEach(() => {
  vi.useFakeTimers();
  reports.length = 0;
  visibility = 'visible';
  boundary.path = '/';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  vi.spyOn(document, 'referrer', 'get').mockReturnValue('https://search.example/results');
  vi.stubGlobal('isSecureContext', true);
  Object.defineProperty(navigator, 'sendBeacon', {
    configurable: true,
    value: (url: string, body: string) => {
      expect(url).toBe('/api/analytics/event');
      reports.push(JSON.parse(body) as Report);
      return true;
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('reports a page as soon as it is shown', () => {
  render(<ClientBeacon />);
  expect(reports).toMatchObject([{ path: '/', duration: 0, referrer: 'https://search.example/results' }]);
});

it('waits with a page that opens in the background until somebody looks at it', () => {
  visibility = 'hidden';
  render(<ClientBeacon />);
  act(() => void vi.advanceTimersByTime(60_000));
  act(() => void window.dispatchEvent(new Event('pagehide')));
  expect(reports).toEqual([]);
  show('visible');
  expect(shownPages()).toEqual(['/']);
});

it('adds up only the time the page is in view', () => {
  render(<ClientBeacon />);
  act(() => void vi.advanceTimersByTime(10_000));
  show('hidden');
  act(() => void vi.advanceTimersByTime(300_000));
  show('visible');
  act(() => void vi.advanceTimersByTime(5_000));
  show('hidden');
  expect(shownPages()).toEqual(['/']);
  expect(reports.at(-1)?.duration).toBe(15_000);
});

it('reports the next page of the same visit without a source', () => {
  const { rerender } = render(<ClientBeacon />);
  boundary.path = '/explore';
  rerender(<ClientBeacon />);
  expect(shownPages()).toEqual(['/', '/explore']);
  expect(reports.at(-1)?.referrer).toBeUndefined();
});

it('keeps admin pages to itself', () => {
  boundary.path = '/admin/analytics';
  render(<ClientBeacon />);
  expect(reports).toEqual([]);
});

it('leaves a page without https working and uncounted', () => {
  vi.stubGlobal('isSecureContext', false);
  render(<ClientBeacon />);
  expect(reports).toEqual([]);
});
