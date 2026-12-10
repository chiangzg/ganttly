import { describe, expect, it } from 'vitest';
import {
  createEmptyFile,
  validateGanttlyFile,
  validateTask,
  formatAjvErrors,
} from '../src/index.js';

describe('createEmptyFile', () => {
  it('produces a file that validates against schema.json', () => {
    const file = createEmptyFile({ name: 'test' });
    const result = validateGanttlyFile(file);
    expect(result.ok, formatAjvErrors(result.errors)).toBe(true);
  });

  it('defaults to zh-CN locale and zh-CN calendar shell', () => {
    const file = createEmptyFile();
    expect(file.project.locale).toBe('zh-CN');
    expect(file.calendar.id).toBe('zh-CN');
    expect(file.calendar.weekStart).toBe(1);
    expect(file.calendar.weekends).toEqual([0, 6]);
    expect(file.tasks).toEqual([]);
    expect(file.schemaVersion).toBe(2);
  });

  it('honors provided options', () => {
    const file = createEmptyFile({ name: 'x', locale: 'en', calendarId: 'en-US' });
    expect(file.project.name).toBe('x');
    expect(file.project.locale).toBe('en');
    expect(file.calendar.id).toBe('en-US');
  });
});

describe('validateGanttlyFile', () => {
  it('rejects unknown top-level keys', () => {
    const file = createEmptyFile() as unknown as Record<string, unknown>;
    file.bogus = true;
    const result = validateGanttlyFile(file);
    expect(result.ok).toBe(false);
  });

  it('rejects wrong schemaVersion', () => {
    const file = createEmptyFile();
    // 1 is the previous version — normalizeFile migrates it, but raw AJV
    // validation (which runs on post-normalize data) must still reject it.
    const bad = { ...file, schemaVersion: 1 };
    const result = validateGanttlyFile(bad);
    expect(result.ok).toBe(false);
  });

  it('rejects bad locale enum', () => {
    const file = createEmptyFile();
    const bad = { ...file, project: { ...file.project, locale: 'ja' } };
    const result = validateGanttlyFile(bad);
    expect(result.ok).toBe(false);
  });

  it('rejects progress out of range', () => {
    const file = createEmptyFile();
    const task = {
      id: 't1',
      name: 'x',
      parentId: null,
      order: 0,
      start: '2026-01-05',
      end: '2026-01-09',
      duration: 5,
      progress: 150,
      isMilestone: false,
      dependencies: [],
      constraints: { type: 'none' },
      assignments: [],
      customFields: {},
    };
    const bad = { ...file, tasks: [task] };
    const result = validateGanttlyFile(bad);
    expect(result.ok).toBe(false);
  });
});

describe('validateTask', () => {
  const baseTask = {
    id: 't1',
    name: 'design',
    parentId: null,
    order: 0,
    start: '2026-01-05',
    end: '2026-01-09',
    duration: 5,
    progress: 0,
    isMilestone: false,
    dependencies: [],
    constraints: { type: 'none' },
    assignments: [],
    customFields: {},
  };

  it('accepts a valid task', () => {
    expect(validateTask(baseTask).ok).toBe(true);
  });

  it('accepts a milestone with duration 0', () => {
    expect(
      validateTask({ ...baseTask, duration: 0, isMilestone: true, end: '2026-01-05' }).ok,
    ).toBe(true);
  });

  it('accepts unique overtime dates and rejects duplicates', () => {
    expect(validateTask({ ...baseTask, overtimeDates: ['2026-01-10', '2026-01-11'] }).ok).toBe(
      true,
    );
    expect(validateTask({ ...baseTask, overtimeDates: ['2026-01-10', '2026-01-10'] }).ok).toBe(
      false,
    );
  });

  it('rejects unknown dependency type', () => {
    const bad = {
      ...baseTask,
      dependencies: [{ targetId: 't2', type: 'XX', lag: 0 }],
    };
    expect(validateTask(bad).ok).toBe(false);
  });

  it('rejects malformed date', () => {
    expect(validateTask({ ...baseTask, start: '2026/01/05' }).ok).toBe(false);
  });

  it('accepts priority 0-3 and rejects anything outside the quadrant range', () => {
    // priority-matrix spec §2.1 (schemaVersion 2 re-based 1..4 → 0..3)
    for (const priority of [0, 1, 2, 3]) {
      expect(validateTask({ ...baseTask, priority }).ok).toBe(true);
    }
    for (const priority of [4, 5, -1, 2.5, '2', null]) {
      expect(validateTask({ ...baseTask, priority }).ok).toBe(false);
    }
  });
});

describe('formatAjvErrors', () => {
  it('formats errors as readable strings', () => {
    const result = validateGanttlyFile({ schemaVersion: 99 });
    const formatted = formatAjvErrors(result.errors);
    expect(typeof formatted).toBe('string');
    expect(formatted.length).toBeGreaterThan(0);
  });
});
