import { expect, test, type Page } from '@playwright/test';

/**
 * Performance guard (PRD §7.2, M3.19).
 *
 * Loads tasks via the store and measures scroll cost *relative to a light
 * scroll on the same page and session* — not against an absolute FPS floor.
 * Absolute FPS measures the runner, not the app: healthy CI samples ranged
 * 10.8–14.8 FPS (clean main once missed the old floor of 15) while a dev
 * laptop lands ~24 FPS, so any absolute threshold is either loose or flaky.
 *
 * Metric: median 1000-task scroll-frame ms ÷ median 5-task scroll-frame ms.
 * Both phases are damage-driven (every step really redraws), so the pacing is
 * meaningful in headless — an idle-rAF anchor is NOT usable there (with no
 * damage, headless services rAF callbacks back-to-back and the median dt
 * measures 0ms). Runner speed roughly cancels out in the ratio:
 *   healthy laptop        ≈ 2.5×    (heavy ~42ms vs light at the ~16.7ms vsync cap)
 *   healthy CI            ≈ 3–6×    (heavy 67–93ms at 10.8–14.8 FPS)
 *   worst-case slow runner ≈ ≤9×    (heavy scales with the machine, light stays
 *                                    pinned at the vsync cap, so the ratio grows
 *                                    with machine slowness — accounted for below)
 *   broken virtualisation ≈ 20–60×  (all 1000 rows redrawn per frame, FPS ~1–2)
 * MAX_SCROLL_SLOWDOWN = 15 sits between the worst healthy case and the best
 * broken case.
 *
 * The scroll is driven through the *same* store path the real wheel handler
 * uses (`GanttCanvas` → `setScroll` → `useProjectStore.setState`), so every
 * step triggers a genuine React re-render + canvas redraw (`assembleScene` →
 * `renderScene`) — not an idle frame. Virtualisation is exercised too: only
 * the visible row/column band is drawn each frame.
 *
 * Both tests are tagged `@perf` and excluded from the sharded CI suite run
 * (`--grep-invert '@perf'`); they run serially in their own CI job so
 * parallel workers cannot contend for CPU during the measurement. Before the
 * split they forced the whole suite to `workers: 1` on CI.
 */
const WARMUP_FRAMES = 15;
const LIGHT_FRAMES = 60;
const HEAVY_FRAMES = 120;
const SCROLL_STEP_PX = 40;
const MAX_SCROLL_SLOWDOWN = 15;
// Absolute backstop: even on a loaded runner a virtualised 1000-task frame
// stays well under this (healthy CI measured 67–93ms; slowest plausible
// ~150ms), while broken virtualisation is ≥350ms (FPS ≤ 2–3). The ratio and
// the backstop must BOTH hold, so a pathologically fast light anchor or an
// unusually slow heavy run alone cannot slip past the guard.
const MAX_FRAME_MS = 250;

interface ScrollStats {
  scrollMedianMs: number;
  scrollFps: number;
  finalScrollLeft: number;
}

/** Replace the project's tasks with `count` flat tasks (optionally with a
 * matching baseline + activate it, to stress the comparison assembly). */
async function loadTasks(page: Page, opts: { count: number; withBaseline?: boolean }) {
  await page.evaluate(({ count, withBaseline }) => {
    const store = (window as unknown as { __ganttlyStore?: unknown }).__ganttlyStore;
    const view = (window as unknown as { __ganttlyViewStore?: unknown }).__ganttlyViewStore as
      { getState: () => { setActiveBaselineId(id: string | null): void } } | undefined;
    if (!store) throw new Error('store not exposed');
    const tasks = [];
    const baselineTasks = [];
    for (let i = 0; i < count; i++) {
      tasks.push({
        id: `t${i}`,
        name: `Task ${i}`,
        parentId: null,
        order: i,
        start: '2026-01-05',
        end: '2026-01-09',
        duration: 5,
        progress: 0,
        isMilestone: false,
        // A long FS chain stresses dependency edge assembly during redraw.
        dependencies:
          !withBaseline && i > 0 ? [{ targetId: `t${i - 1}`, type: 'FS' as const, lag: 0 }] : [],
        constraints: {},
        assignments: [],
        customFields: {},
      });
      baselineTasks.push({
        id: `t${i}`,
        start: '2026-01-05',
        end: '2026-01-09',
        duration: 5,
        progress: 0,
      });
    }
    const file = (store as { getState: () => { file: unknown } }).getState().file as {
      tasks: unknown[];
      baselines: unknown[];
    };
    (store as { setState: (s: unknown) => void }).setState({
      file: withBaseline
        ? {
            ...file,
            tasks,
            baselines: [
              {
                id: 'b1',
                name: '基线',
                capturedAt: '2026-01-01T00:00:00.000Z',
                tasks: baselineTasks,
              },
            ],
          }
        : { ...file, tasks, baselines: [] },
    });
    view?.getState().setActiveBaselineId(withBaseline ? 'b1' : null);
  }, opts);
}

/**
 * Scroll through the store path for `warmup + frames` frames and report the
 * median per-frame cost of the measured window (medians keep a few GC spikes
 * from moving the result). Damage-driven, so per-frame dt is real even in
 * headless.
 */
function measureScroll(page: Page, frames: number): Promise<ScrollStats> {
  return page.evaluate(
    ({ warmup, frames, step }) => {
      const store = (window as unknown as { __ganttlyStore?: unknown }).__ganttlyStore;
      if (!store) throw new Error('store not exposed');
      const s = store as {
        getState: () => { file: { viewState: { scrollLeft: number } } };
        setState: (patch: unknown) => void;
      };
      const pushScroll = (left: number) => {
        const f = s.getState().file;
        s.setState({ file: { ...f, viewState: { ...f.viewState, scrollLeft: left } } });
      };
      const median = (xs: number[]): number => {
        const sorted = [...xs].sort((a, b) => a - b);
        const mid = Math.floor(sorted.length / 2);
        const upper = sorted[mid] ?? 0;
        if (sorted.length % 2) return upper;
        const lower = sorted[mid - 1] ?? upper;
        return (lower + upper) / 2;
      };

      return new Promise<ScrollStats>((resolve) => {
        let last = 0;
        let left = 0;
        let done = 0;
        const samples: number[] = [];

        const tick = (now: number) => {
          const dt = now - last;
          last = now;
          left += step;
          pushScroll(left);
          if (done >= warmup) samples.push(dt);
          done++;
          if (samples.length >= frames) {
            const scrollMedianMs = median(samples);
            resolve({
              scrollMedianMs,
              scrollFps: (frames / samples.reduce((a, b) => a + b, 0)) * 1000,
              finalScrollLeft: left,
            });
            return;
          }
          requestAnimationFrame(tick);
        };
        // The first rAF callback only sets `last` — the very first dt (which
        // includes everything since page load) must not enter the samples.
        requestAnimationFrame((now) => {
          last = now;
          requestAnimationFrame(tick);
        });
      });
    },
    { warmup: WARMUP_FRAMES, frames, step: SCROLL_STEP_PX },
  );
}

async function expectWithinCliff(page: Page, opts: { withBaseline?: boolean } = {}) {
  // Light anchor first: the per-frame floor of the same canvas on this
  // machine, measured with a 5-task project.
  await loadTasks(page, { count: 5 });
  const light = await measureScroll(page, LIGHT_FRAMES);

  await loadTasks(page, { count: 1000, withBaseline: opts.withBaseline });
  const heavy = await measureScroll(page, HEAVY_FRAMES);

  const ratio = heavy.scrollMedianMs / light.scrollMedianMs;
  // Sanity check: the scroll must have actually advanced, which proves the
  // store path (and therefore the redraw effect) really executed. If this
  // fails, the numbers above are meaningless — we measured idle frames.
  expect(heavy.finalScrollLeft, 'scroll actually advanced during sampling').toBeGreaterThan(0);
  expect(
    ratio,
    `heavy ${heavy.scrollMedianMs.toFixed(1)}ms vs light ${light.scrollMedianMs.toFixed(
      1,
    )}ms → ×${ratio.toFixed(2)} (heavy ≈${heavy.scrollFps.toFixed(1)} FPS)`,
  ).toBeLessThanOrEqual(MAX_SCROLL_SLOWDOWN);
  expect(
    heavy.scrollMedianMs,
    `heavy frame median ${heavy.scrollMedianMs.toFixed(1)}ms (≈${heavy.scrollFps.toFixed(1)} FPS)`,
  ).toBeLessThanOrEqual(MAX_FRAME_MS);
}

test('1000-task canvas scrolls smoothly', { tag: '@perf' }, async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: '新建任务' })).toBeVisible();

  await expectWithinCliff(page);
});

/**
 * Baseline comparison performance (baseline-comparison spec §9.4).
 *
 * The active baseline adds per-frame work (snapshot map build + per-row
 * variance lookup) on top of the normal render. The O(n) assembly must keep
 * the slowdown ratio near the plain 1000-task number — far above 1× but well
 * below the ~20–60× broken-virtualisation cliff.
 */
test(
  '1000-task canvas with active baseline scrolls smoothly',
  { tag: '@perf' },
  async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('button', { name: '新建任务' })).toBeVisible();

    await expectWithinCliff(page, { withBaseline: true });
  },
);
