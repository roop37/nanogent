# Web dashboard

Next.js App Router, Neon Auth and Postgres. Users sign in with GitHub, Google or email and password, start tasks, watch
them, review the diff, and work with imported GitHub repositories. This file is for working on the app. For everything
else:

| Need | Read |
| --- | --- |
| Environment variables | [docs/configuration.md](../../docs/configuration.md) |
| Deploying, migrating, GitHub App and Neon setup | [docs/operations.md](../../docs/operations.md) |
| GitHub projects, sessions, drafts, commits and pull requests | [docs/workspace.md](../../docs/workspace.md) |
| Security model | [docs/security.md](../../docs/security.md) |

Auth endpoints are public so people can sign in. Every other route and every dashboard page checks the session on the
server before reading data, and scopes queries by the signed-in user's id.

## Local development

From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm --filter @nanogent/config... --filter @nanogent/controller... build
pnpm --filter @nanogent/web dev
```

Supply configuration through the process environment; do not put credentials in this checkout. No environment files
are included. A production build needs no credentials and makes no calls to Neon, the runner or a model:

```sh
pnpm --filter @nanogent/web build
```

For real sign-in and data you need a Neon branch with Neon Auth. For UI work without any service, use test mode below.

## Checks

```sh
scripts/check.sh                      # everything, including the browser tests
pnpm --filter @nanogent/web test      # unit and database tests
pnpm --filter @nanogent/web test:smoke
```

Route tests use fake sessions and controllers. Database tests start a disposable Postgres in Docker when Docker is
available and use a fake runner notifier; they cover quota accounting and competing submissions from separate pools. The
browser tests (Playwright) start a local Next dev server with a scripted in-memory backend and a test session cookie, and
never contact an external service. They cover sign-in redirects, social sign-in wiring, project import and branch pinning,
submission, live events, reload recovery, cancellation, Home views, sidebar scope, palette navigation and history,
mobile navigation, and password visibility.

The browser tests run from `scripts/check.sh` when Playwright's Chromium is installed:
`pnpm --filter @nanogent/web exec playwright install chromium` (use `PLAYWRIGHT_BROWSERS_PATH` for another location).
Otherwise they print a skip reason; the macOS sandbox's denial of Chromium's Mach-port registration also skips with a
message. Any other browser failure or test failure is fatal.

### Test mode and screenshots

`NANOGENT_WEB_TEST_MODE=1` serves seeded demo data without any service. It works only with `NODE_ENV=development`,
`NANOGENT_ENV=test` and no `VERCEL` variable, and throws otherwise. Never set it on a deployment. The cookie
`nanogent-test-session=signed-in` selects the seeded account with ten tasks. Three are active, so cancel one before submitting another.
`nanogent-test-session=empty` selects a separate empty account, which the submission tests use. New runs in test mode
advance on new event cursors, so a replay or an interrupted response can be fetched again.

```sh
pnpm --filter @nanogent/web shots
```

The command waits for the local app and task feed, blocks external requests, and writes PNGs to the ignored
`apps/web/.shots/`. It captures each Home view, the first-task form, Settings and the palette on desktop, with
separate images for hovered and selected rows and cards. It also captures the mobile navigation, drawer and budget
popover, plus the sign-in, new-task and task detail screens. A fixed clock and reduced motion keep captures stable.

## Using the interface

Home offers a table, board and timeline with shared filters and search. Needs you shows approvals and tasks that failed
in the past 24 hours. An empty account can start a task with a public repository URL and an optional template.

The sidebar lists tasks that need you, active tasks and up to five other recently finished tasks. Settings controls
sidebar scope and grouping. Drag the sidebar edge or use the arrow keys on its resize handle to set its width
between 240 and 320 px. The sidebar footer shows the signed-in account.

On screens below 900 px, use the bottom tabs to open Home, New task and Settings. Home shows tasks as cards. The
hamburger opens the sidebar drawer and the header budget chip shows today's limit. On larger screens, the status
bar shows today's budget and the default model.

Settings apply immediately and persist in the browser. Export and import use a versioned JSON file. The command
palette remembers up to three commands for the current account in the browser.

- **Shortcuts:** Cmd/Ctrl+K opens the command palette. Cmd/Ctrl+B toggles the sidebar. N opens New task outside a
  text field. Cmd/Ctrl+Enter submits the task form. Cmd/Ctrl+. opens task cancellation. In the sidebar and Home
  table, arrow keys move between tasks and Enter opens the focused task. In a diff, J and K move between files and
  `[` / `]` collapse or expand all files.
- **Polling:** the run list refreshes every five seconds while any run is active and every thirty seconds otherwise.
  Hidden tabs stop all polling and abort outstanding requests; returning to the tab refreshes at once. Keeping polling
  quiet matters because the free Neon database sleeps only when nothing queries it.
- **Tabs** last for the browser session. If storage is denied they fall back to memory. The timeline uses UTC dates.
- **Task review:** Result shows the full written answer (or the summary for a code change) with a copy button. Activity
  groups each command with its output and follows new events; scroll up to read, "Jump to latest" to follow again. Changes
  shows the patch, with a split view from 1100 px, expandable context limited to what the patch contains, the first 2,000
  lines of long files until "Show rest", and copy or download of the whole patch. Verification shows the harness command,
  exit code, duration and output. Events lists the raw records and can copy a filtered set as JSON. Reloading rebuilds
  everything from the recorded events.
