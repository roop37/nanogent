# Configuration

Every environment variable the code reads, in one place. Nothing is read from files and nothing belongs in the
repository. Set variables in the process environment: Vercel project settings for the web app, a systemd
`EnvironmentFile` for the runner, your shell for the CLI.

"Web", "Runner" and "CLI" say which process reads the variable. Variables used by more than one process must have the
same value everywhere they are set.

## Shared

| Variable | Used by | Default | Purpose |
| --- | --- | --- | --- |
| `NANOGENT_ENV` | Web, Runner, CLI | `development` | `development`, `test` or `production`. In production the web app offers only Sonnet (unless `NANOGENT_WEB_MODELS` says otherwise) and the CLI defaults to Sonnet at high effort. Web test mode refuses to start unless this is `test`. |
| `NANOGENT_DATABASE_URL` | Web, Runner, `pnpm db:migrate` | none, required | Postgres connection string for the Neon branch that holds runs and the Neon Auth users. |
| `NANOGENT_OPENAI_MODELS`, `NANOGENT_OPENROUTER_MODELS` | Web, Runner | unset (provider disabled) | JSON model catalogs, see below. Use identical values on both. |

## Web (Vercel)

| Variable | Default | Purpose |
| --- | --- | --- |
| `NEON_AUTH_BASE_URL` | none, required | Neon Auth URL of the branch, including its `/<db>/auth` path. |
| `NEON_AUTH_COOKIE_SECRET` | none, required | Random string of at least 32 characters. Keep it stable; changing it signs everyone out. Neon does not generate it. |
| `NANOGENT_AUTH_PROVIDERS` | `google,github` | Social sign-in buttons to show: `github`, `google`, both, or empty for none. |
| `NANOGENT_WEB_MODELS` | Haiku (not production) or Sonnet (production) | Comma-separated Anthropic model ids to offer, or `off` to offer only OpenAI/OpenRouter models. |
| `NANOGENT_DAILY_CAP_USD` | `1` | Per-user daily model-cost budget, counting budgets reserved for active runs. |
| `NANOGENT_MAX_RUN_COST_USD` | `1` | Per-run cost ceiling, also capped by the daily budget. |
| `NANOGENT_RUNNER_URL` | unset | Wake-up endpoint of the runner, for example `http://<server-ip>:8787/wake`. Without it, runs wait for the runner's next sweep (up to 15 minutes). |
| `NANOGENT_WAKE_SECRET` | unset | Signs wake-up requests. At least 32 characters; same value as on the runner. |
| `NANOGENT_GITHUB_ORIGIN` | none | The deployment's public origin, such as `https://nanogent.hoizr.com`, no trailing slash. Used to build GitHub callback URLs. |
| `NANOGENT_GITHUB_APP_SLUG` | none | The GitHub App's URL slug. |
| `NANOGENT_GITHUB_CLIENT_ID`, `NANOGENT_GITHUB_CLIENT_SECRET` | none | The GitHub App's OAuth credentials. |
| `NANOGENT_GITHUB_TOKEN_KEY` | none | 32 random bytes as unpadded base64url. Encrypts stored GitHub tokens. Losing or changing it makes every stored connection unreadable; users must reconnect GitHub. |
| `NANOGENT_WEB_TEST_MODE` | unset | `1` serves seeded demo data for browser tests. Only works with `NODE_ENV=development`, `NANOGENT_ENV=test` and no `VERCEL`. Never set it on a deployment. |
| `NEXT_TELEMETRY_DISABLED` | unset | `1` turns off Next.js telemetry. |

The web app needs no model or sandbox keys. Do not add them to Vercel.

## Runner

| Variable | Default | Purpose |
| --- | --- | --- |
| `NANOGENT_ANTHROPIC_API_KEY` | unset | Claude API key. |
| `NANOGENT_OPENAI_API_KEY` | unset | OpenAI API key. |
| `NANOGENT_OPENROUTER_API_KEY` | unset | OpenRouter API key. |
| `NANOGENT_WAKE_SECRET` | none, required, 32+ characters | Verifies wake-up requests from the web app. |
| `NANOGENT_SANDBOX` | `docker` | `docker` or `daytona`. |
| `DAYTONA_API_KEY` | unset | Only with `NANOGENT_SANDBOX=daytona`. |
| `NANOGENT_CONCURRENCY` | `2` | Runs at the same time. Sized for 2 cores and 12 GB. |
| `NANOGENT_RUNNER_PORT` | `8787` | Port for `POST /wake` and `GET /healthz`. |
| `NANOGENT_SWEEP_SEC` | `900` | How often an idle runner looks in the database anyway. |
| `NANOGENT_DRAIN_SEC` | `300` | Time running runs get to finish on shutdown. |
| `DOCKER_HOST` | system default | Rootless Docker needs `unix:///run/user/<uid>/docker.sock`. |

The runner needs at least one provider key. Each run carries its provider and model; the runner uses the matching key.
Keys stay in the runner process and are never passed to a sandbox.

## CLI

| Variable | Default | Purpose |
| --- | --- | --- |
| `NANOGENT_MODEL` | `claude-haiku-5-5`, or `claude-sonnet-5-5` in production | Model for `nanogent run` and `nanogent eval`. `--model` overrides it. |
| `NANOGENT_EFFORT` | `medium`, or `high` in production | Reasoning effort. `--effort` overrides it. |
| `NANOGENT_REFUSAL_FALLBACK` | `off`, or `on` in production | Server-side refusal fallback (never sent for Haiku). `--fallback on\|off` overrides it. |
| `NANOGENT_HOME` | `~/.nanogent` | Where local runs and eval reports are stored. |
| `NANOGENT_ANTHROPIC_API_KEY`, `NANOGENT_OPENAI_API_KEY`, `NANOGENT_OPENROUTER_API_KEY` | unset | Provider keys, as for the runner. `--provider` picks the provider. |

Tests never call a model API; the model client is replaced with scripted responses.

## Model catalogs

Anthropic models are built in (Opus 5.5, Sonnet 5.5, Haiku 5.5, priced in `packages/config/src/pricing.ts`). OpenAI and
OpenRouter models are listed as JSON arrays. Each entry has `id`, `label`, `input` and `output`; rates are US dollars per
million tokens. Direct OpenAI entries may also set `cacheRead` and `cacheWrite`. For OpenRouter, `input` and `output` are
routing price ceilings, and the cost OpenRouter reports for each request is what gets recorded.

```json
[{"id":"gpt-4.1-mini","label":"GPT-4.1 mini","input":0.4,"output":1.6,"cacheRead":0.1}]
```

Choose text models that support Chat Completions function calling. OpenRouter ids look like `vendor/model`. A provider
is only offered on the dashboard when its catalog is set on the web app, and only runs when the runner has its key.
Run a paid eval against a model before adding its catalog to Vercel (see [evals/README.md](../evals/README.md)).

## Budgets and limits

A run has its own limits (turns, tool calls, tokens, dollars, wall-clock time). On top of that the web app enforces, per
user:

- **Three active runs** at a time.
- **A daily budget** (`NANOGENT_DAILY_CAP_USD`). Active runs keep their full budget reserved, including across midnight;
  finished runs count their recorded cost on the UTC day they finished; costs recorded in events count even if a run
  has no result. A request that would exceed the budget is rejected, never silently reduced.
- **A per-run ceiling** (`NANOGENT_MAX_RUN_COST_USD`).

Admission is serialised per user with a Postgres advisory lock, so two web instances cannot both pass the same check. The
budget is not a provider billing cap: a model response already in flight can overshoot a run's limit, and sandbox,
database and hosting costs are not included.

Hosted runs accept credential-free HTTPS URLs on `github.com`, `gitlab.com` and `bitbucket.org`, plus imported GitHub
projects. The repository must be public; an inaccessible repository fails during clone. The web app makes no server-side
request to inspect arbitrary URLs.

A saved run is picked up by the runner, so a lost wake-up only delays it. If something fails after a run was saved, the
response keeps its run id and the UI says the start could not be confirmed; the queued row keeps its reservation and can
be cancelled.
