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

A push to `main` is checked by CI (`.github/workflows/ci.yml`: lint, typecheck, unit, Docker and browser tests, plus CodeQL).
When CI passes, the **Deploy** workflow (`.github/workflows/deploy.yml`) releases that exact commit, always in this order,
because each step makes the next one safe:

1. **Migrate the database** (`pnpm db:migrate` with the Neon connection string). It applies every pending migration and
   leaves the `neon_auth` schema alone. Keep migrations additive (new tables and columns) so the previous web and runner
   versions keep working while the next steps run. If one is not additive, say so in its commit message.
2. **Update the runner** over SSH. The pipeline's key can run one command, `deploy <sha>`, which checks out that commit
   (it must be on `origin/main`), builds, rebuilds the sandbox image only if its files changed, restarts the service and
   waits for the health check. If anything fails, it puts the previous commit back.
3. **Deploy the web app** to Vercel with the CLI (`vercel deploy --prod`). Vercel's own Git deployment of `main` is turned
   off in `apps/web/vercel.json`, so a push can never reach production before steps 1 and 2. Pull requests still get Vercel
   preview builds.
4. **Check both services**: the web sign-in page answers and the runner's health endpoint answers.

Only one deploy runs at a time. If a step fails the pipeline stops there; later steps do not run. A failed run can be
re-run from the Actions tab.

**Roll back** by running the Deploy workflow by hand (Actions, Deploy, Run workflow) with an older commit's sha. It deploys
that commit through the same steps. Migrations only move forward, so rolling back leaves new tables and columns in place;
older code ignores them.

**Secrets and settings** the pipeline uses. They live in the GitHub `production` environment, which only the `main` branch
may use, so pull requests and forks never see them:

| Name | Kind | What it is |
| --- | --- | --- |
| `NANOGENT_DATABASE_URL` | secret | Neon connection string used for migrations. |
| `VERCEL_TOKEN` | secret | A Vercel token for the account that owns the project. |
| `DEPLOY_SSH_KEY` | secret | Private key of the restricted deploy user on the runner host. |
| `DEPLOY_HOST` | secret | Address of the runner host. |
| `DEPLOY_KNOWN_HOSTS` | secret | The host's pinned SSH key, so the pipeline cannot be pointed at another machine. |
| `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`, `WEB_URL` | variables | Which Vercel project to deploy and which URL to check. |
| `DEPLOY_ENABLED` | repository variable | `true` switches the Deploy workflow on. Set it only after the secrets exist. |

Rotating a secret means setting it again in the environment; nothing else changes.

### Deploying by hand

If the pipeline is off or broken, release in the same order from a trusted machine:

```sh
pnpm install --frozen-lockfile
pnpm db:migrate                       # asks for the connection string, or reads NANOGENT_DATABASE_URL
ssh deploy@<runner-host> "deploy <commit-sha>"   # with the deploy key, or follow "Updating the runner" below
vercel deploy --prod                  # from the repo root, linked to the project
```

Then smoke test: start one small public task, watch it finish verified, cancel another, reload mid-run, and confirm a
second account cannot open the first account's run URL.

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
- Production is deployed by the pipeline, not by Vercel's Git integration: `apps/web/vercel.json` turns off Git
  deployments of `main`. The Git link stays so pull requests get preview builds.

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
10. **Deploy user for the pipeline.** Create a `deploy` user with no usable password (`usermod -p '*' deploy`) and install
    the two scripts from `apps/worker/deploy/`: `nanogent-deploy` to `/usr/local/sbin/` and `nanogent-deploy-ssh` to
    `/usr/local/bin/`, both owned by root. Allow only the first through sudo, in `/etc/sudoers.d/nanogent-deploy`:
    `deploy ALL=(root) NOPASSWD: /usr/local/sbin/nanogent-deploy *`. Put the pipeline's public key in
    `/home/deploy/.ssh/authorized_keys` with the options
    `restrict,command="/usr/local/bin/nanogent-deploy-ssh"`, so the key can run `deploy <sha>` and nothing else (no shell,
    no terminal, no forwarding). Check it: any other command must be refused, and `deploy <sha>` for a commit that is not
    on `origin/main` must be rejected.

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

- **Server updates.** Security updates install by themselves (`unattended-upgrades`), but a new kernel or libc only takes
  effect after a reboot, which is manual. Check now and then:
  ```sh
  ssh <runner-host> 'apt list --upgradable 2>/dev/null | grep -vc Listing; ls /var/run/reboot-required 2>&1'
  ```
  To reboot, first make sure no run is active (nothing `queued` or `running`), then `sudo systemctl reboot`. The runner, the
  user's Docker service and the firewall rules all start by themselves; confirm with the public health check
  (`GET /healthz` on the wake port) and one small test run. The service unit waits for the Docker socket, because after a
  boot the socket can appear a few seconds late.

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
| Pipeline secrets (database URL, Vercel token, deploy key and host) | GitHub `production` environment, and wherever you keep the originals | Create new ones and set them again; revoke the old Vercel token and remove the old key from the deploy user's `authorized_keys`. |
