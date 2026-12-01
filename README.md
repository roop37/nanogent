# Nanogent

Nanogent takes a git repository and a task written in plain English, works on it inside a locked-down container,
runs the tests itself and gives you back a summary and a diff.

It is a harness, not a model. The interesting parts are the boring ones: what the agent is allowed to touch, how long
and how much it may spend, where its commands run, and whether the result actually passes before anyone calls it done.

```
$ nanogent run --repo tests/fixtures/repos/calc-bug \
    --task "The validation tests fail. Fix parseAmount so the tests pass." \
    --verify "node --test"
...
completed: Fixed parseAmount in index.js ...
Verified: PASS
Cost: $0.0009
diff --git a/index.js b/index.js
...
```

## How a run works

1. A container is created from `packages/sandbox/docker`. The repo is cloned (or copied) and any `--setup` commands run
   with network access.
2. The network is cut. The model works in `/workspace` through a shell tool and a file editor tool.
3. When the agent submits, Nanogent runs the `--verify` command itself. A run only counts as completed if that passes.
4. The diff is collected, every event is recorded, and the container is removed.

Every run has limits on turns, tool calls, tokens, dollars and wall-clock time. See [docs/security.md](docs/security.md)
for the threat model.

## Two ways to use it

**Command line.** Runs locally in Docker and stores runs under `~/.nanogent`. This is what the quick start below uses.

**Hosted dashboard.** A web app (Next.js on Vercel, sign-in with Neon Auth) where signed-in users:

- start runs on public repositories and watch the agent's commands and the tests live,
- review the result as a pull-request-style diff and cancel runs,
- connect GitHub, import repositories (private ones can be browsed, not run), keep named sessions with draft edits, and
  publish reviewed work to a work branch and open a pull request.

Runs are queued in Postgres (Neon) and executed by a runner on a server we control. The web app never holds model or
sandbox credentials, and the runner never holds GitHub credentials. Claude models are enabled; OpenAI and OpenRouter
adapters exist but are switched off until they pass the evals. See [docs/architecture.md](docs/architecture.md).

## Quick start (CLI)

Requires Node 24, pnpm 10 and Docker.

```bash
pnpm install
scripts/check.sh                       # lint, typecheck, unit tests, docker tests, browser tests
export NANOGENT_ANTHROPIC_API_KEY=...
pnpm nanogent run --repo <git-url-or-path> --task "..." --verify "npm test"
pnpm nanogent list                     # earlier runs
pnpm nanogent show <run-id>
pnpm nanogent gc                       # remove leftover sandbox containers
pnpm eval --check                      # sanity-check the eval tasks (no model calls)
```

`NANOGENT_ENV` defaults to `development`, which uses Claude Haiku at medium effort. All settings are in
[docs/configuration.md](docs/configuration.md). Tests never call a model API; the model client is replaced with scripted
responses.

## Documentation

| Read | For |
| --- | --- |
| [docs/design.md](docs/design.md) | Goals, principles, modules, targets and the product plan |
| [docs/architecture.md](docs/architecture.md) | How a run executes, locally and hosted |
| [docs/workspace.md](docs/workspace.md) | GitHub projects, sessions, drafts, commits and pull requests |
| [docs/security.md](docs/security.md) | Threat model, sandbox and credential handling, known gaps |
| [docs/configuration.md](docs/configuration.md) | Every environment variable |
| [docs/operations.md](docs/operations.md) | Setup, release order, runner host, troubleshooting |
| [docs/decisions/](docs/decisions/) | Why things are the way they are |
| [evals/README.md](evals/README.md) | The task suites and how runs are graded |
| [apps/web/README.md](apps/web/README.md), [apps/worker/README.md](apps/worker/README.md) | Working on the web app and the runner |
| [ROADMAP.md](ROADMAP.md) | What is open |

## Status

Early but running: the CLI, the eval suites, the hosted dashboard, the runner and the GitHub workspace all work end to
end. Hosted runs use Claude only. Private repositories cannot be run. Open items are in [ROADMAP.md](ROADMAP.md) and
known security gaps in [docs/security.md](docs/security.md#known-gaps).

## License

Apache-2.0
