/**
 * Top-level Gantt editor view (PRD §5.1).
 *
 * Layout:
 *   ┌─────────────────────────────────────────────────┐
 *   │ ProjectHeader + Toolbar                         │
 *   ├──────────────┬───────────────────┬──────────────┤
 *   │ TaskTable    │ GanttCanvas       │ TaskDrawer   │
 *   │ (WBS list)   │ (date grid+bars)  │ (docked      │
 *   │              │                   │  inspector)  │
 *   ├──────────────┴───────────────────┴──────────────┤
 *   │ StatusBar                                       │
 *   └─────────────────────────────────────────────────┘
 *
 * The TaskDrawer is a DOCKED inspector (plan §3.7): a sibling flex child of
 * the main content row (not a page-level absolute overlay), so opening it
 * shrinks the canvas via its existing ResizeObserver instead of covering the
 * toolbar/canvas. It renders null when closed.
 *
 * The TaskTable and GanttCanvas share scroll-Y (a row at index N must align
 * on both sides). The Toolbar drives high-level actions; the StatusBar shows
 * save state and undo/redo availability.
 *
 * View modes (useViewStore.viewMode) all keep ProjectHeader/Toolbar/StatusBar
 * and the shared ContextMenu / BatchActionBar / UndoToastStack:
 *   task      → TaskTable + GanttCanvas
 *   resource  → ResourceList + ResourceLoadCanvas
 *   priority  → TaskTable + PriorityMatrix (priority-matrix spec §4.1)
 * TaskDrawer is a docked flex child of whichever branch is active — except in
 * the priority view, where it floats as an overlay (user decision
 * 2026-12-14): the canvas views absorb the drawer via ResizeObserver redraw,
 * but the matrix is DOM flow layout, so a docked drawer would visibly reflow
 * its quadrants.
 */
import { useLayoutEffect } from 'react';
import { Toolbar } from './Toolbar';
import { TaskTable } from './TaskTable';
import { GanttCanvas } from './GanttCanvas';
import { ResourceList } from './ResourceList';
import { ResourceLoadCanvas } from './ResourceLoadCanvas';
import { PriorityMatrix } from './PriorityMatrix';
import { StatusBar } from './StatusBar';
import { TaskDrawer } from './TaskDrawer';
import { ContextMenu } from './ContextMenu';
import { BatchActionBar } from './BatchActionBar';
import { RemoteUpdateBanner } from './editor/RemoteUpdateBanner';
import { useViewStore } from '@/store/useViewStore';
import { jumpToToday } from '@/lib/jumpToToday';
import { ProjectHeader } from './projects/ProjectHeader';
import { UndoToastStack } from '@/lib/toast';
import { useEditorShortcuts } from './useEditorShortcuts';
import { useRemoteEvents } from '@/hooks/useRemoteEvents';

export function GanttView() {
  const viewMode = useViewStore((s) => s.viewMode);
  // Global undo/redo/save shortcuts (plan §4.2). Mounted here so the listener
  // is alive whenever the editor is on screen, regardless of which pane has focus.
  useEditorShortcuts();
  // Subscribe to remote workspace events (spec §11.3); no-op for local scope.
  useRemoteEvents();

  // Land the timeline on today when the editor opens. This component mounts
  // only once the project is loaded (App gates on loadState==='ready') and
  // remounts on every project switch, so the jump runs exactly once per
  // editor load. In-session view switches (task ↔ resource ↔ priority) keep
  // this component mounted and therefore don't re-jump — the horizontal
  // position survives the detour (priority-matrix spec §4.4). Layout effect
  // so the scrollLeft is committed before the first paint (no January flash).
  useLayoutEffect(() => {
    jumpToToday();
  }, []);

  return (
    <div className="flex h-full flex-col">
      <div data-editor-navigation className="shrink-0">
        <ProjectHeader />
        <Toolbar />
      </div>
      <RemoteUpdateBanner />
      {/* `relative` anchors the floating BatchActionBar (plan §4.6). */}
      <div className="relative flex flex-1 overflow-hidden">
        {viewMode === 'resource' ? (
          <>
            <ResourceList />
            <ResourceLoadCanvas />
            <TaskDrawer />
          </>
        ) : viewMode === 'priority' ? (
          // priority-matrix spec §4.1: same shape as the task/resource views —
          // the task tree stays, only the right-hand pane changes. TaskDrawer
          // must be mounted in every branch or double-click could not open it.
          // Here it floats as an overlay (user decision 2026-12-14) so the
          // matrix keeps its width; z-30 keeps it above BatchActionBar.
          <>
            <TaskTable />
            <PriorityMatrix />
            <div className="absolute inset-y-0 right-0 z-30 shadow-xl">
              <TaskDrawer />
            </div>
          </>
        ) : (
          <>
            <TaskTable />
            <GanttCanvas />
            <TaskDrawer />
          </>
        )}
        <BatchActionBar />
      </div>
      <StatusBar />
      <ContextMenu />
      <UndoToastStack />
    </div>
  );
}
