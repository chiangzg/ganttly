import { describe, expect, it } from 'vitest';
import { computeTodayScrollLeft, type TodayViewport } from '@/lib/jumpToToday';
import { dateToPixel } from '@/engine/layout';

const VIEWPORT: TodayViewport = { width: 800 };

describe('computeTodayScrollLeft', () => {
  it('centers today in the viewport', () => {
    const origin = '2026-01-05';
    const today = '2026-07-01';
    const scrollLeft = computeTodayScrollLeft(origin, today, 'week', VIEWPORT);
    // today's pixel position minus half the viewport → the today-line lands
    // at the horizontal center of the chart.
    expect(scrollLeft).toBe(dateToPixel(today, origin, 'week') - 400);
  });

  it('clamps to ≥ 0 when today is before the origin', () => {
    // All tasks in the future — the chart cannot scroll left of the origin,
    // so the jump stays at the left edge.
    const scrollLeft = computeTodayScrollLeft('2027-03-01', '2026-12-11', 'week', VIEWPORT);
    expect(scrollLeft).toBe(0);
  });

  it('stays at 0 when today is the origin itself', () => {
    expect(computeTodayScrollLeft('2026-12-11', '2026-12-11', 'week', VIEWPORT)).toBe(0);
  });
});
