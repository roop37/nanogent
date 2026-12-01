# 0015. Dashboard layout and browser preferences

## Context

The activity bar and explorer took separate columns to do one job. The overview also offered only a table, which made
it harder to scan tasks by state or date.

## Decision

Use one labelled sidebar for navigation, task history and account actions. It exposes Home, Templates and Settings,
and becomes a drawer on narrow screens. Open tasks can use editor tabs or replace the current view.

Home presents the same task feed as a table, board or timeline. Each view shares the filters and state icons. A
finished task is labelled Verified when a check passes and Done otherwise. The Done filter and board column also
include canceled tasks, which keep their Canceled label and icon.

Use one accent action in the active view. Separate areas with spacing and dark surface tones. CSS variables define
the frame (`#141414`), sidebar (`#181818`), content (`#1f1f1f`), raised (`#252526`) and overlay (`#2b2b2d`) surfaces.
Primary buttons use `#0078d4`, and links and focus rings use `#3794ff`. State icons share the same colours across views.
Use Inter for UI text, tabular figures for time and cost, and JetBrains Mono for code and identifiers. Keep focus
rings visible and respect both browser and system motion preferences.

Use “task” in the interface. Routes, database records and events retain “run”.

Store preferences as versioned JSON in the browser. Density, Home view, last filter, grouping, tab behavior, motion
and sidebar width apply immediately. Export and import provide a portable copy. Preferences do not require an account
schema change or a server request.

## Consequences

The sidebar takes more space than an icon rail and can be resized or collapsed. Browser preferences apply on the
current browser and can be moved by importing a settings file. The same task can be opened from any Home view or from
the sidebar.
