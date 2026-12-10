/**
 * Priority constants + runtime guard (priority-matrix spec §2.1).
 *
 * `schema.json` constrains `Task.priority` to integers 0..3. This module is the
 * TypeScript-side counterpart for paths that check the value by hand instead of
 * running the whole document through AJV (normalize, MCP, UI).
 */
import type { TaskPriority } from './types.js';

/** Every valid priority, lowest number first (P0 is the most urgent quadrant). */
export const TASK_PRIORITIES = [0, 1, 2, 3] as const satisfies readonly TaskPriority[];

export function isTaskPriority(value: unknown): value is TaskPriority {
  return value === 0 || value === 1 || value === 2 || value === 3;
}
