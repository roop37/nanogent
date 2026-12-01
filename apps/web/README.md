# Web dashboard

Next.js App Router, Neon Auth and Postgres. Users sign in with GitHub, Google or email and password, start runs, watch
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
submission, live events, reload recovery, cancellation, the command palette and the mobile drawer.

The browser tests run from `scripts/check.sh` when Playwright's Chromium is installed:
`pnpm --filter @nanogent/web exec playwright install chromium` (use `PLAYWRIGHT_BROWSERS_PATH` for another location).
Otherwise they print a skip reason; the macOS sandbox's denial of Chromium's Mach-port registration also skips with a
message. Any other browser failure or test failure is fatal.

### Test mode and screenshots

`NANOGENT_WEB_TEST_MODE=1` serves seeded demo data without any service. It works only with `NODE_ENV=development`,
`NANOGENT_ENV=test` and no `VERCEL` variable, and throws otherwise. Never set it on a deployment. The cookie
`nanogent-test-session=signed-in` selects the seeded account (eight runs: running, queued, blocked, three verified, one
failed verification, one cancelled; three are active, so cancel one before submitting another).
`nanogent-test-session=empty` selects a separate empty account, which the submission tests use. New runs in test mode
advance on new event cursors, so a replay or an interrupted response can be fetched again.

```sh
pnpm --filter @nanogent/web shots
```

starts its own test-mode dev server, blocks external requests, and writes PNGs to the ignored `apps/web/.shots/` at
1440 × 900 and 390 × 844: sign-in, sign-up, home (with runs and empty), new run, running, verified, failed, cancelled and
long-diff runs, the command palette, the collapsed explorer and the mobile drawer and tabs. Reduced motion keeps the
captures stable and the servers hide Next.js development indicators.

## Using the interface

The dark interface uses VS Code Dark Modern colours, Inter for text and JetBrains Mono for code and numbers (fonts are
bundled, nothing loads from a font service). The frame has an activity bar, a resizable run explorer (220 to 420 px),
session editor tabs and a status bar with the day's budget. Below 900 px the explorer becomes a drawer and tabs become a
title switcher.

- **Shortcuts:** Cmd/Ctrl+K command palette (commands and runs), Cmd/Ctrl+B toggle the explorer, N new run outside a text
  field, Cmd/Ctrl+Enter submit the new-run form, Cmd/Ctrl+. cancel the open run. In the explorer, up/down moves and Enter
  opens. In a diff, J and K move between files and `[` / `]` collapse or expand all files.
- **Polling:** the run list refreshes every five seconds while any run is active and every thirty seconds otherwise.
  Hidden tabs stop all polling and abort outstanding requests; returning to the tab refreshes at once. Keeping polling
  quiet matters because the free Neon database sleeps only when nothing queries it.
- **Tabs** last for the browser session; if storage is denied they fall back to memory. "Today" and "Earlier" use UTC dates.
- **Run review:** Result shows the full written answer (or the summary for a code change) with a copy button. Activity
  groups each command with its output and follows new events; scroll up to read, "Jump to latest" to follow again. Changes
  shows the patch, with a split view from 1100 px, expandable context limited to what the patch contains, the first 2,000
  lines of long files until "Show rest", and copy or download of the whole patch. Verification shows the harness command,
  exit code, duration and output. Events lists the raw records and can copy a filtered set as JSON. Reloading rebuilds
  everything from the recorded events.
