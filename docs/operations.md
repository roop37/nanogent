# Operations

How the hosted service is put together, released and looked after. Variables are listed in
[configuration.md](configuration.md); the reasoning behind the design is in [architecture.md](architecture.md).

## What runs where

| Part | Where | Notes |
| --- | --- | --- |
| Web app and API | Vercel, project `nanogent` | Next.js, root directory `apps/web`. Serves the dashboard and talks to GitHub. Holds no model or sandbox keys. |
| Database and sign-in | Neon | One branch holds Nanogent's tables (`public`) and Neon Auth's (`neon_auth`). Free plan: scale-to-zero cannot be turned off. |
| Runner | A server we control (Oracle Always Free Arm, Ubuntu 24.04) | One systemd service. Executes runs in rootless Docker. Holds the model keys. |
| GitHub App | github.com | Lets users import repositories and publish work. One app per deployment. |

The runner makes outbound connections only, plus one inbound port for the wake-up message.

## Releasing

Always in this order, because each step makes the next one safe.

1. **Merge to `main`** and wait for CI. `scripts/check.sh` must pass locally or in CI; it runs unit tests, Docker
   integration tests and the browser tests.
2. **Migrate the database.** Run this whenever the release adds a file under `packages/store/drizzle/`:
   ```sh
   pnpm install --frozen-lockfile
   pnpm db:migrate     # asks for the connection string, or reads NANOGENT_DATABASE_URL
   ```
   It applies every pending migration and leaves the `neon_auth` schema alone. Keep migrations additive (new tables and
   columns) so the previous web and runner versions keep working while the next two steps run. If one is not additive,
   say so in its commit message and do steps 2 to 4 back to back.
3. **Update the runner** (below), so it understands anything the new web app can save.
4. **Deploy the web app** to Vercel (`vercel --prod` from the repo root, or the Git integration).
5. **Smoke test.** Start one small public task, watch it finish verified, cancel another, reload mid-run, and confirm a
   second account cannot open the first account's run URL.

There are no down-migrations. To roll back, redeploy the previous web commit and restart the runner on the previous
commit; the extra tables and columns stay and are ignored.

### Updating the runner

On the runner host, as the service user:

```sh
cd /opt/nanogent/repo
git pull --ff-only
pnpm install --frozen-lockfile
pnpm --filter @nanogent/worker... build
pnpm sandbox:build        # only when packages/sandbox/docker changed; needs DOCKER_HOST set for rootless Docker
```

Then restart and check:

```sh
sudo systemctl restart nanogent-runner      # running runs get NANOGENT_DRAIN_SEC to finish
curl --fail --silent http://127.0.0.1:8787/healthz
sudo journalctl -u nanogent-runner -n 20 --no-pager
```

The health endpoint only proves the process is listening. A real task proves queue pickup and execution.

## One-time setup

### Neon

Auth is provisioned on the Neon branch. Do not create a second Auth project or run Better Auth migrations yourself.

- Run the Neon CLI (`neon init`, `neon deploy`) in a scratch directory, not in this checkout; it writes `.env.local` and
  editor files. Copy only the values you need into Vercel's secret settings. It writes `NEON_AUTH_BASE_URL`,
  `NEON_AUTH_JWKS_URL` and `DATABASE_URL`: the web app uses the first unchanged, does not need the second, and reads the
  database string as `NANOGENT_DATABASE_URL`. Neon does not create `NEON_AUTH_COOKIE_SECRET`; make your own.
- Under Auth → Configuration → Domains, add every origin the web app is served from, each with `https://` and no
  trailing slash. A `403 INVALID_ORIGIN` at sign-in means an origin is missing. These domains also control where OAuth and
  email verification may redirect.
- Social sign-in: create a GitHub OAuth App and a Google OAuth client. Callback URL is `{NEON_AUTH_BASE_URL}/callback/github`
  (or `/google`), where the base URL already ends in `/<db>/auth`. Add each client id and secret under Auth → Settings →
  OAuth providers, or with `neon neon-auth oauth-provider add --provider-id github --oauth-client-id ... --oauth-client-secret ...`.
  Google's shared credentials are fine for development only. These secrets live in Neon, not in our environment.
- If email verification is on, production needs custom SMTP.

### GitHub App

Register one GitHub App for the deployment (Settings → Developer settings → GitHub Apps):

- Homepage URL: the deployment origin. Callback URL: `<origin>/api/github/callback`. Setup URL: `<origin>/projects`.
- Installation: any account. Keep "Expire user authorization tokens" on. Leave "Request user authorization during
  installation" off; the dashboard starts authorization and installation as separate steps. Webhooks are not used.
- Repository permissions: **Metadata: Read-only**, **Contents: Read and write**, **Pull requests: Read and write**.
  Import and browsing need only read access; pushing and opening pull requests need the write permissions. After
  changing permissions, an owner of each existing installation has to approve them.

Set the `NANOGENT_GITHUB_*` variables from [configuration.md](configuration.md) in Vercel Production. Generate the token
key with 32 random bytes (for example `openssl rand -base64 32 | tr '+/' '-_' | tr -d '='`). Keep a copy somewhere safe:
Vercel sensitive values cannot be read back.

### Vercel

- `vercel link` at the repo root, framework Next.js, root directory `apps/web`, with access to files outside it enabled.
- Install command `cd ../.. && pnpm install --frozen-lockfile`, build command
  `cd ../.. && pnpm exec turbo run build --filter=@nanogent/web`.
- Add the web variables for Production and Preview. Do not add `NANOGENT_WEB_TEST_MODE`.
- Add each custom domain to the project and to Neon's trusted domains.

### The runner host

Written for Ubuntu 24.04 on Arm. Everything except the firewall rules runs as a dedicated `nanogent` user.

1. Install Docker from Docker's apt repository including `docker-ce-rootless-extras`, plus `uidmap`,
   `dbus-user-session` and `slirp4netns`. Disable the system-wide daemon (`systemctl disable --now docker docker.socket`).
2. Create the user (`useradd --create-home nanogent`), confirm it has entries in `/etc/subuid` and `/etc/subgid`, and run
   `loginctl enable-linger nanogent`.
3. Ubuntu 24.04 blocks unprivileged user namespaces. Allow them for rootlesskit only, in
   `/etc/apparmor.d/usr.bin.rootlesskit`:
   ```
   abi <abi/4.0>,
   include <tunables/global>
   /usr/bin/rootlesskit flags=(unconfined) {
     userns,
     include if exists <local/usr.bin.rootlesskit>
   }
   ```
   then `systemctl reload apparmor`.
4. Let the user's session limit CPU and memory: `/etc/systemd/system/user@.service.d/delegate.conf` containing
   `[Service]` and `Delegate=cpu cpuset io memory pids`, then `systemctl daemon-reload`.
5. As `nanogent`, run `dockerd-rootless-setuptool.sh install` with `XDG_RUNTIME_DIR=/run/user/<uid>` set.
6. Install Node 24 from the official tarball (verify its checksum) and enable corepack.
7. Clone the repo to `/opt/nanogent/repo`, then `pnpm install --frozen-lockfile`, `pnpm build` and `pnpm sandbox:build`.
8. Write `/etc/nanogent/runner.env` (`root:nanogent`, mode 640) with the runner variables and
   `DOCKER_HOST=unix:///run/user/<uid>/docker.sock`. Quote values that contain `&`.
9. Install [`apps/worker/deploy/nanogent-runner.service`](../apps/worker/deploy/nanogent-runner.service) and
   `systemctl enable --now nanogent-runner`.

Firewall, on the host and in the cloud provider's network rules:

- **Inbound:** allow SSH and one TCP port for the wake-up (default 8787). Nothing else. The endpoint only accepts signed
  requests; see [security.md](security.md#runner-host).
- **Outbound, for the service user only.** Sandboxes have network access while setup commands run, and users can supply
  setup commands, so block the user's access to internal networks. Keep DNS to the provider's resolver working:
  ```sh
  U=$(id -u nanogent)
  for net in 169.254.0.0/16 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10; do
    iptables -I OUTPUT 1 -m owner --uid-owner $U -d $net -j REJECT
  done
  for p in udp tcp; do iptables -I OUTPUT 1 -m owner --uid-owner $U -d 169.254.169.254 -p $p --dport 53 -j ACCEPT; done
  netfilter-persistent save
  ```
  The DNS accept rules are inserted last so they end up above the rejects. Containers resolve names through the
  provider's resolver at 169.254.169.254; without those two rules every lookup fails. Re-test after any change: from a
  sandbox the provider's metadata service and the host's private address must be unreachable, while `git clone` from
  GitHub and `npm install` still work. Rules like these cover IPv4 only; the host has no global IPv6 address.

## Looking after it

- **Runner logs:** `sudo journalctl -u nanogent-runner -f`. It logs run ids and short errors, never credentials.
- **A run stays `queued`:** the runner is down, the wake secret differs between Vercel and the runner (wake-ups get 401),
  or the runner cannot reach Neon. A run still starts within `NANOGENT_SWEEP_SEC` once the runner is healthy.
- **A run stays `running` after the runner restarted:** the runner marks it failed on its next sweep ("previous worker
  stopped"). Retries are new runs.
- **Neon compute hours:** the free plan allows 100 compute-hours a month. Anything that queries the database constantly
  (including a browser tab left open on the dashboard) keeps it awake. The runner deliberately does not poll while idle.
- **Leftover containers after a hard kill:** `pnpm nanogent gc` removes labelled sandboxes older than an hour.
- **Oracle reclaim:** Oracle can reclaim a free instance idle for 7 days. Upgrading the account to pay-as-you-go keeps the
  free resources and removes the risk.

## Where secrets live

| Secret | Lives in | Recoverable? |
| --- | --- | --- |
| Neon connection string | Vercel, runner env file, local migrations | Yes, from the Neon console. |
| Model API keys | Runner env file only | Reissue at the provider. |
| Wake secret | Vercel and runner env file | Generate a new one and set both. |
| `NEON_AUTH_COOKIE_SECRET` | Vercel | Replace it; everyone signs in again. |
| GitHub App client secret | Vercel | Regenerate in the GitHub App settings. |
| `NANOGENT_GITHUB_TOKEN_KEY` | Vercel | No. Replace it and users reconnect GitHub. Keep a backup if you care about not asking them to. |
| Social sign-in client secrets | Neon | Reissue at GitHub or Google. |
