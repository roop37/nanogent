# Runner

A long-running process that executes hosted runs. It reads `queued` runs from Postgres, runs each in a Docker sandbox
on the same host (or in Daytona), and writes events and the result back. It only makes outbound connections, apart
from one small HTTP endpoint the web app uses to wake it up.

## Configuration

Set these in the process environment (for example a systemd `EnvironmentFile` readable only by the service user). Do
not put them in the repository.

| Variable | Purpose | Default |
| --- | --- | --- |
| `NANOGENT_DATABASE_URL` | Postgres connection URL | required |
| `NANOGENT_ANTHROPIC_API_KEY` | Required for Anthropic runs | |
| `NANOGENT_OPENAI_API_KEY` | Required for OpenAI runs | |
| `NANOGENT_OPENROUTER_API_KEY` | Required for OpenRouter runs | |
| `NANOGENT_WAKE_SECRET` | Shared with the web app; at least 32 characters | required |
| `NANOGENT_ENV` | `development`, `test` or `production` | `development` |
| `NANOGENT_SANDBOX` | `docker` or `daytona` | `docker` |
| `DAYTONA_API_KEY` | Only for `NANOGENT_SANDBOX=daytona` | |
| `NANOGENT_CONCURRENCY` | Runs at the same time | `2` |
| `NANOGENT_RUNNER_PORT` | Port for `POST /wake` and `GET /healthz` | `8787` |
| `NANOGENT_SWEEP_SEC` | Idle look-up interval | `900` |
| `NANOGENT_DRAIN_SEC` | Time given to running runs on shutdown | `300` |

The runner needs at least one provider key. The web app validates the submitted provider and model pair against its
configured catalog. The runner reads the choice from the saved run spec.

### Model catalogs

Set `NANOGENT_OPENAI_MODELS` and `NANOGENT_OPENROUTER_MODELS` as JSON arrays on both the runner and Vercel.
Each entry has `id`, `label`, `input` and `output`. Rates are USD per million tokens. Direct OpenAI can specify
`cacheRead` and `cacheWrite`. OpenRouter uses `input` and `output` as routing price ceilings and records the cost
reported for each request.

Example value for `NANOGENT_OPENAI_MODELS`:

```json
[{"id":"gpt-4.1-mini","label":"GPT-4.1 mini","input":0.4,"output":1.6,"cacheRead":0.1}]
```

Example value for `NANOGENT_OPENROUTER_MODELS`:

```json
[{"id":"google/gemini-4-hydrogen","label":"Gemini 4 Hydrogen","input":1.5,"output":7.5},{"id":"deepseek/deepseek-v3.2","label":"DeepSeek V3.2","input":0.3,"output":0.8}]
```

Choose text models with Chat Completions function calling. OpenRouter only uses routes compatible with the
requested pricing and data collection settings. Check each model's current support and pricing, then run a live
eval from a configured environment before exposing it on Vercel.
[OpenAI model docs](https://developers.openai.com/api/docs/models), [OpenRouter model catalog](https://openrouter.ai/models),
[OpenRouter routing settings](https://openrouter.ai/docs/guides/routing/provider-selection).

```sh
pnpm eval --tasks evals/baseline --provider openai --model gpt-4.1-mini --max-cost 0.15
pnpm eval --tasks evals/baseline --provider openrouter --model google/gemini-4-hydrogen --max-cost 0.15
```

These commands make paid model requests. Enable the catalog on Vercel after validating the selected models and
updating the runner. Keep provider keys in the runner environment.


## Running

```sh
pnpm install --frozen-lockfile
pnpm db:migrate          # once per database
pnpm build
pnpm sandbox:build       # builds the sandbox image
node apps/worker/dist/main.js
```

[`deploy/nanogent-runner.service`](deploy/nanogent-runner.service) is a systemd unit for this. It assumes a dedicated
`nanogent` user (uid 1002) with rootless Docker, the checkout in `/opt/nanogent/repo` and the variables above in
`/etc/nanogent/runner.env` (`root:nanogent`, mode 640). Rootless Docker needs `DOCKER_HOST=unix:///run/user/1002/docker.sock`
in that file; see [security](../../docs/security.md#runner-host).

## Updating a running service

On the runner host, update the service checkout on `main` and build the runner and its workspace dependencies:

```sh
cd /opt/nanogent/repo
git pull --ff-only
pnpm install --frozen-lockfile
pnpm --filter @nanogent/worker... build
```

Restart `nanogent-runner` through systemd and check its local health endpoint. Use the configured port if it differs
from 8787. Restarting lets active runs drain within the service timeout and loads the updated system prompt.
Run `pnpm sandbox:build` before restarting a Docker runner when the sandbox image changes. Draft file deletion
requires the updated image.

```sh
sudo systemctl restart nanogent-runner
curl --fail --silent --show-error http://127.0.0.1:8787/healthz
```

The health endpoint confirms the runner is listening. A hosted task confirms queue pickup and execution.

## Waking the runner

After saving a run the web app posts `{ "runId": "..." }` to `NANOGENT_RUNNER_URL` with an `x-nanogent-signature`
header (`t=<unix seconds>,v1=<hmac-sha256 of "<t>.<body>">`). Wrong, missing or older-than-a-minute signatures get a
401. Open the port in the host's firewall; nothing else needs to be reachable. If the wake-up is lost, the run starts
on the next sweep.

## Tests

`pnpm --filter @nanogent/worker test` runs the loop and the wake-up endpoint against fakes, and the stored-run
executor against a disposable Postgres when Docker is available.
