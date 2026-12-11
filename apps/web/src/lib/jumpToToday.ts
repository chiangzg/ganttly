/**
 * "Jump to today" timeline navigation (editor-interaction-optimization-plan §4.5).
 *
 * Extracted from the Toolbar's Today button so it can be shared with the
 * editor's initial mount: opening a project should land on today's column
 * instead of the persisted (or default scrollLeft=0 → origin, i.e. January)
 * position. Both call sites commit the change as NAVIGATION (direct setState,
 * never an undoable Command), mirroring `revealTask` / `fitProjectRange`.
 *
 * The pure core is split out so it can be unit-tested without a DOM/store,
 * mirroring `fitProjectRange.ts` / `revealTask.ts`.
 */
import type { ZoomLevel } from '@ganttly/schema';
import { dateToPixel, todayISO } from '@/engine/layout';
import { originDateFor } from '@/engine/scene';
import { useProjectStore } from '@/store/useProjectStore';
import { useViewStore } from '@/store/useViewStore';
import { findActiveBaseline } from '@/lib/baseline';

/** Viewport width assumed when `[data-gantt-chart]` isn't mounted yet (CSS px). */
const FALLBACK_VIEWPORT_WIDTH = 800;

export interface TodayViewport {
  /** Chart canvas width (CSS px) — the `[data-gantt-chart]` element. */
  width: number;
}

/**
 * Pure core: scrollLeft that centers `today` in a viewport of `width` px.
 * Clamped to ≥ 0 — the chart cannot scroll left of the origin, so a today
 * before the origin (all tasks in the future) stays at the left edge.
 */
export function computeTodayScrollLeft(
  origin: string,
  today: string,
  zoom: ZoomLevel,
  viewport: TodayViewport,
): number {
  const px = dateToPixel(today, origin, zoom);
  return Math.max(0, px - viewport.width / 2);
}

/**
 * Center today in the chart viewport by writing view state directly to the
 * project store (bypassing the Command/undo stack — plan §6.4 / §9.1).
 * Returns true when the scroll position changed.
 *
 * Reads the chart viewport from the `[data-gantt-chart]` element so the jump
 * matches the actual canvas width, mirroring `fitProjectRange` / `revealTask`.
 * The task view and resource view share `viewState.scrollLeft` (G19), so one
 * write lands both views on today.
 */
export function jumpToToday(): boolean {
  const file = useProjectStore.getState().file;
  const chartEl = document.querySelector('[data-gantt-chart]') as HTMLElement | null;
  const viewport: TodayViewport = {
    width: chartEl ? chartEl.clientWidth : FALLBACK_VIEWPORT_WIDTH,
  };

  // Use the SAME origin the renderer uses (assembleScene → originDateFor).
  // The previous code used file.tasks[0]?.start, which diverged from the
  // renderer's min(earliest task, project.startDate ?? '2026-01-05') and so
  // the "today" button landed on the wrong column (e.g. February).
  // Spec §6.5: include the active baseline so Today stays aligned when
  // comparison extends the chart origin to the left.
  const activeBaseline = findActiveBaseline(
    file.baselines,
    useViewStore.getState().activeBaselineId,
  );
  const origin = originDateFor(file, { activeBaseline });
  const scrollLeft = computeTodayScrollLeft(origin, todayISO(), file.viewState.zoom, viewport);
  if (scrollLeft === file.viewState.scrollLeft) return false;

  // Direct setState — navigation, NOT an undoable edit (plan §6.4 / §9.1).
  useProjectStore.setState({
    file: {
      ...file,
      viewState: { ...file.viewState, scrollLeft },
    },
  });
  return true;
}
