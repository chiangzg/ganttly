import { expect, test, type Page } from '@playwright/test';

/**
 * "今天" navigation E2E, two scenarios:
 *
 * 1. Initial editor load lands on today (no click). GanttView mounts with a
 *    load-time `jumpToToday()` so the timeline opens centered on the red
 *    today-line instead of the origin (which defaults to '2026-01-05' — i.e.
 *    January — for a project without tasks/startDate).
 * 2. The "今天" button keeps working. Root cause of the historical bug: the
 *    button computed the pixel offset from file.tasks[0]?.start, but the
 *    renderer anchors on originDateFor(file) = min(earliest task start,
 *    project.startDate ?? '2026-01-05'); the fix shares the exact same
 *    originDateFor + centering computation with scenario 1 (lib/jumpToToday.ts).
 *
 * Both assert the red today-line lands inside the visible chart viewport,
 * recomputing its viewport-local X with the same formula as the renderer
 * (dateToPixel(today, origin, zoom) - scrollLeft).
 */

interface FileState {
  // Tasks are a partial shape here — we only read start/id, but the injected
  // objects carry the full Task shape. Use a permissive type to avoid spelling
  // out every field in this test.
  tasks: Array<{ start: string; id: string } & Record<string, unknown>>;
  project: { startDate?: string };
  viewState: { scrollLeft: number; zoom: string };
}

/** Today-line X in viewport coords + chart viewport width (renderer formula). */
async function todayLineX(page: Page) {
  return page.evaluate(() => {
    const s = (window as unknown as { __ganttlyStore?: unknown }).__ganttlyStore as
      { getState: () => { file: FileState } } | undefined;
    const file = s!.getState().file;
    // Mirror the renderer's originDateFor: min(earliest task, project.startDate ?? '2026-01-05').
    const fallback = file.project.startDate ?? '2026-01-05';
    const minStart = file.tasks.reduce(
      (min, t) => (t.start < min ? t.start : min),
      file.tasks[0]?.start ?? fallback,
    );
    const origin = minStart < fallback ? minStart : fallback;
    const scrollLeft = file.viewState.scrollLeft;
    const zoom = file.viewState.zoom;
    const COLUMN_WIDTH: Record<string, number> = { day: 32, week: 140, month: 120, year: 80 };
    const DAYS_PER_COLUMN: Record<string, number> = { day: 1, week: 7, month: 30, year: 30 };
    const pxPerDay = COLUMN_WIDTH[zoom]! / DAYS_PER_COLUMN[zoom]!;
    const today = new Date();
    const todayIso = `${today.getUTCFullYear()}-${String(today.getUTCMonth() + 1).padStart(2, '0')}-${String(today.getUTCDate()).padStart(2, '0')}`;
    const [oy, om, od] = origin.split('-').map(Number);
    const [ty, tm, td] = todayIso.split('-').map(Number);
    const dayDelta = Math.round(
      (Date.UTC(ty!, tm! - 1, td!) - Date.UTC(oy!, om! - 1, od!)) / 86_400_000,
    );
    const todayPx = dayDelta * pxPerDay;
    const chartEl = document.querySelector('[data-gantt-chart]') as HTMLElement | null;
    return {
      todayX: todayPx - scrollLeft,
      viewportWidth: chartEl ? chartEl.clientWidth : 800,
    };
  });
}

async function assertTodayVisible(page: Page, message: string) {
  const { todayX, viewportWidth } = await todayLineX(page);
  expect(todayX, `${message} [0, ${viewportWidth}]`).toBeGreaterThanOrEqual(0);
  expect(todayX).toBeLessThanOrEqual(viewportWidth);
}

test('editor opens with the timeline already on today (no click)', async ({ page }) => {
  await page.goto('/');
  // Wait for the store to finish init and the mount-time jump to settle.
  await page.waitForTimeout(500);
  await assertTodayVisible(page, 'today line should be inside the viewport on load');
});

test('今天 button scrolls the viewport so today is visible', async ({ page }) => {
  await page.goto('/');
  // Wait for the store to finish init (it can overwrite injected state).
  await page.waitForTimeout(500);

  // Inject one task that starts in early January — this guarantees the
  // renderer's originDate differs from today by many months, which is exactly
  // the scenario where the old bug surfaced.
  await page.evaluate(() => {
    const store = (window as unknown as { __ganttlyStore?: unknown }).__ganttlyStore as
      | {
          getState: () => { file: FileState };
          setState: (s: { file: FileState }) => void;
        }
      | undefined;
    if (!store) throw new Error('store not exposed');
    const file = store.getState().file;
    store.setState({
      file: {
        ...file,
        tasks: [
          {
            id: 'early',
            name: 'Early task',
            parentId: null,
            order: 0,
            start: '2026-01-05',
            end: '2026-01-09',
            duration: 5,
            progress: 0,
            isMilestone: false,
            dependencies: [],
            constraints: {},
            assignments: [],
            customFields: {},
          },
        ],
      },
    });
  });

  // Click the Today button (idempotent on top of the load-time jump — it
  // recomputes today's center from the injected task's origin).
  await page.getByRole('button', { name: '今天' }).click();

  // After the click, today's column must be within the visible window.
  await assertTodayVisible(page, 'today line should be inside the viewport after click');
});
