# Runner

A long-running process that executes hosted runs. It reads `queued` runs from Postgres, runs each in a Docker sandbox
on the same host (or in Daytona), and writes events and the result back. It only makes outbound connections, apart
from one small HTTP endpoint the web app uses to wake it up.

Settings are in [docs/configuration.md](../../docs/configuration.md#runner). Installing, updating and troubleshooting the
service are in [docs/operations.md](../../docs/operations.md). The threat model is in
[docs/security.md](../../docs/security.md#runner-host). This file covers how the process behaves.

## How it works

- **Finding work.** It looks in the database when it is woken, every five seconds while it has runs in progress, and every
  `NANOGENT_SWEEP_SEC` (15 minutes) otherwise. It does not poll while idle on purpose: a scale-to-zero database would
  never sleep.
- **Waking.** After saving a run the web app posts `{ "runId": "..." }` to `NANOGENT_RUNNER_URL` with an
  `x-nanogent-signature` header (`t=<unix seconds>,v1=<hmac-sha256 of "<t>.<body>">`). Wrong, missing or
  older-than-a-minute signatures get a 401; bodies over 2 KB get a 413; more than five accepted calls a second get a 429.
  `GET /healthz` answers `ok`. If a wake-up is lost, the run starts on the next sweep.
- **Running.** Up to `NANOGENT_CONCURRENCY` runs at once. Each takes a Postgres advisory lock, so a second runner (or a
  duplicate wake-up) never executes the same run twice. A run found `running` with no live worker is marked failed.
- **Providers and keys.** The run carries its provider and model; the runner uses the matching key from its environment and
  needs at least one. It never passes a key, the database URL or any GitHub credential to a sandbox.
- **Stopping.** On `SIGTERM` it stops taking runs and gives running ones `NANOGENT_DRAIN_SEC` to finish, then cancels them.

## Running it

```sh
pnpm install --frozen-lockfile
pnpm db:migrate          # first time, and on every release that adds a migration; see docs/operations.md
pnpm build
pnpm sandbox:build       # builds the sandbox image
node apps/worker/dist/main.js
```

[`deploy/nanogent-runner.service`](deploy/nanogent-runner.service) is a systemd unit for this. It assumes a dedicated
`nanogent` user (uid 1002) with rootless Docker, the checkout in `/opt/nanogent/repo` and the variables in
`/etc/nanogent/runner.env` (`root:nanogent`, mode 640), including
`DOCKER_HOST=unix:///run/user/1002/docker.sock`.

Updating a running service (pull, build, rebuild the sandbox image when `packages/sandbox/docker` changed, restart,
check) is in [docs/operations.md](../../docs/operations.md#updating-the-runner).
The `deploy/` folder also holds `nanogent-deploy` and `nanogent-deploy-ssh`, the scripts the release pipeline uses on
the host (see [docs/operations.md](../../docs/operations.md#releasing)).

## Trying a model provider

The OpenAI and OpenRouter catalogs are described in [docs/configuration.md](../../docs/configuration.md#model-catalogs).
To evaluate a model before offering it to users, run the dependency-backed tasks against it from a shell that has the
provider key. These commands make paid requests:

```sh
pnpm eval --tasks evals/baseline --provider openai --model gpt-4.1-mini --max-cost 0.15
pnpm eval --tasks evals/baseline --provider openrouter --model vendor/model --max-cost 0.15
```

(`pnpm eval` rebuilds the workspace first.) Enable the catalog on Vercel only after the runner has been updated and the
results are acceptable.

## Tests

`pnpm --filter @nanogent/worker test` runs the loop and the wake-up endpoint against fakes, and the stored-run executor
against a disposable Postgres when Docker is available.
