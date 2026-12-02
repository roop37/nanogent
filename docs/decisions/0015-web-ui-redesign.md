# 0015. Dashboard layout and browser preferences

## Context

Home is where users decide which tasks to review and which can wait. Repeating the full task list in the sidebar
makes that decision harder, especially on narrow screens.

## Decision

Use one sidebar for workspace navigation, open work and account actions. By default, the task list shows approvals,
failures, active work and up to five other finished tasks. The grouping control can arrange that list by status,
by repository or as a flat list. Settings can show active work only or the full task list.

Home has table, board and timeline views with shared filters and search. A Needs you section shows pending approvals
and failures finished in the past 24 hours. Task rows summarize the outcome and line counts when the list has the
result and patch. A finished task is labelled Verified when a check passes and Done otherwise. Canceled tasks
appear in Done on the board with a muted card. Below 900 px, Home uses task cards, the sidebar opens in a drawer,
and a bottom bar links to Home, New task and Settings.

Use six dark surfaces for the frame, sidebar, content, panels, raised controls and overlays. Separate surfaces with
tone and spacing, use accent tints and a left edge for selection, and mark status with both text and colour. Use
Inter for UI text, tabular figures for time and cost, and JetBrains Mono for code and identifiers. Respect both
browser and system motion preferences.

The command palette groups recent commands, other commands and tasks. Keep three recent commands per account in the
current browser. Use versioned JSON for exportable preferences, including density, Home view, filters, sidebar
scope and grouping, tabs, motion and sidebar width. Routes, records and events retain the term “run”.

## Consequences

Preferences apply immediately and require no account schema change or server call. The server builds list summaries from
results it already has. Users can review the same task from Home, the sidebar or the palette.
