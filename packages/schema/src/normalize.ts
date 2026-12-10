/**
 * Defensive normalization for loaded `GanttlyFile` objects.
 *
 * Runs BEFORE AJV validation (`validateGanttlyFile`) so that older files —
 * which predate newer fields — pass validation. Most data-model changes are
 * additive (new optional fields); value-range changes (schemaVersion 2's
 * priority re-base) ship as explicit migrate steps keyed on `schemaVersion`.
 * Either way, normalization is the only migration machinery we need.
 *
 * It ALSO strips forward-incompatible keys (fields a NEWER app may have added)
 * via `stripUnknownFields`, so a file exported by a newer version still loads
 * in an older version. Stripped paths are reported through `options.onStripped`.
 *
 * Why this lives in the schema package (and takes an injected holiday
 * provider): the schema package has no dependency on `@ganttly/calendar-data`,
 * so the zh-CN holiday backfill is injected by the caller (the web app, which
 * already depends on both packages). This keeps the package dependency graph
 * acyclic and lets the schema package stay a pure leaf.
 *
 * Update cadence: when a P1 feature extends the schema (e.g. Resource.capacity,
 * TaskConstraints.type), add the default-fill for the new field here IN THE
 * SAME change set, so old files load cleanly.
 */
import { stripUnknownFields } from './stripUnknown.js';
import { isTaskPriority } from './priority.js';
import { SCHEMA_VERSION } from './types.js';
import type { GanttlyFile, Holiday } from './types.js';

export interface NormalizeFileOptions {
  /**
   * Returns the holiday list for a calendar region. When provided, a zh-CN file
   * whose `calendar.holidays` is empty is backfilled with the bundled dataset
   * (older exports shipped without holidays). Injected by the caller to avoid a
   * schema → calendar-data dependency.
   */
  getHolidays?: (region: string) => Holiday[];
  /**
   * Invoked with the list of unknown fields stripped for forward compatibility
   * (see `stripUnknownFields`). A newer app may export optional fields an
   * older app's strict schema rejects; we drop them before validation and
   * report the paths here so the caller can warn the user. Only called when at
   * least one field was removed. No-op when omitted.
   */
  onStripped?: (paths: string[]) => void;
}

/**
 * Returns a normalized copy of `file` with all optional P1 fields defaulted.
 *
 * Mutates nothing — returns a shallow-cloned top level so callers that hold
 * the original reference are unaffected. Nested objects that are modified
 * (currently only `calendar`) are cloned before mutation.
 *
 * Safe to call on a freshly `createEmptyFile()` result (no-op) and on a file
 * that has already been normalized (idempotent).
 */
export function normalizeFile(file: GanttlyFile, options: NormalizeFileOptions = {}): GanttlyFile {
  // Forward-compatibility: drop any keys the current schema does not know
  // (e.g. a field a newer app added). Must run FIRST so the additive
  // default-fills below see a schema-clean object. Report what was dropped.
  if (options.onStripped) {
    const { file: stripped, removed } = stripUnknownFields(file);
    if (removed.length > 0) options.onStripped(removed);
    file = stripped;
  } else {
    file = stripUnknownFields(file).file;
  }

  // Shallow clone so we never mutate the caller's object.
  const next: GanttlyFile = { ...file };

  // ---- migrate schemaVersion 1 → 2 -------------------------------------------
  // v2 re-based Task.priority from 1..4 to 0..3 (P1→P0 … P4→P3). The ranges
  // overlap, so the file's own `schemaVersion` is what tells old values apart
  // from new ones: a v1 file has every present priority decremented and is
  // stamped v2; v2 files skip this entirely (idempotent). Values outside v1's
  // 1..4 were already invalid under v1 — the per-task guard below drops them.
  // Runtime inputs come from IO boundaries (IndexedDB / JSON / DB rows) cast
  // to GanttlyFile, so the version must be read defensively.
  const isV1 = (file as { schemaVersion?: unknown }).schemaVersion === 1;
  if (isV1) next.schemaVersion = SCHEMA_VERSION;

  // ---- calendar ------------------------------------------------------------
  // Backfill zh-CN holidays for older exports that shipped an empty list.
  // (Absorbed from ImportMenu.tsx's former inline patch.)
  if (options.getHolidays && next.calendar.holidays.length === 0 && next.calendar.id === 'zh-CN') {
    next.calendar = {
      ...next.calendar,
      holidays: options.getHolidays('zh-CN'),
    };
  }

  // ---- resources -----------------------------------------------------------
  // P1 Resource.capacity defaults to 1.0 (full-time). Old files (or resources
  // created before the field existed) omit it; person-day math treats a missing
  // capacity as 1.0, so we materialize the default here for consistency.
  if (next.resources.length > 0) {
    let mutated = false;
    const resources = next.resources.map((r) =>
      r.capacity === undefined ? ((mutated = true), { ...r, capacity: 1.0 }) : r,
    );
    if (mutated) next.resources = resources;
  }

  // ---- tasks ---------------------------------------------------------------
  // P1 TaskConstraints is now `{ type: ConstraintType; date?: string }`. Old
  // MVP files wrote `constraints: {}` (empty record) — which fails the new
  // `required: ["type"]`. Normalize empty/missing type to 'none'.
  //
  // Task.overtimeDates is optional on disk for schema-v1 compatibility. We
  // materialize an empty array for older files and canonicalize valid arrays
  // so effort calculations never see duplicate or out-of-range dates.
  if (next.tasks.length > 0) {
    let mutated = false;
    const tasks = next.tasks.map((t) => {
      let normalized = t;
      if (!t.constraints || typeof t.constraints !== 'object' || t.constraints.type === undefined) {
        mutated = true;
        normalized = { ...normalized, constraints: { type: 'none' as const } };
      }

      if (t.overtimeDates === undefined) {
        mutated = true;
        normalized = { ...normalized, overtimeDates: [] };
      } else if (t.overtimeDates.every((date) => typeof date === 'string')) {
        const overtimeDates = [...new Set(t.overtimeDates)]
          .filter((date) => date >= t.start && date <= t.end)
          .sort();
        if (
          overtimeDates.length !== t.overtimeDates.length ||
          overtimeDates.some((date, index) => date !== t.overtimeDates![index])
        ) {
          mutated = true;
          normalized = { ...normalized, overtimeDates };
        }
      }

      // v1 → v2 migration: shift the quadrant number down by one. Only v1
      // files enter this branch, so 1..3 here unambiguously mean old values.
      if (isV1 && normalized.priority !== undefined) {
        mutated = true;
        if (
          typeof normalized.priority === 'number' &&
          normalized.priority >= 1 &&
          normalized.priority <= 4
        ) {
          normalized = {
            ...normalized,
            priority: (normalized.priority - 1) as typeof normalized.priority,
          };
        } else {
          normalized = { ...normalized };
          delete normalized.priority;
        }
      }

      // Task.priority must be 0..3 (priority-matrix spec §2.1). A hand-edited
      // or malformed value would fail validation for the WHOLE file, so drop it
      // and let the task read as "not triaged". There is deliberately no
      // default-fill here: absent IS the untriaged state.
      if (normalized.priority !== undefined && !isTaskPriority(normalized.priority)) {
        mutated = true;
        normalized = { ...normalized };
        delete normalized.priority;
      }

      return normalized;
    });
    if (mutated) next.tasks = tasks;
  }

  return next;
}
