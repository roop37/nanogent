# 0014: One release pipeline, in a fixed order

The web app, the database schema and the runner depend on each other: a new web build can save run fields an old runner
rejects, and new code can query tables a migration has not created yet. Vercel's Git integration deployed the web app on
every push to `main`, immediately, and nothing updated the database or the runner. In practice the live site ran ahead of
both.

Releases now go through one GitHub Actions workflow that starts only when CI has passed on `main`: apply migrations,
update the runner, deploy the web app, check both. Each step runs only if the previous one succeeded, and only one deploy
runs at a time. Vercel's own deployment of `main` is turned off (`apps/web/vercel.json`); pull requests keep their preview
builds.

The runner is updated over SSH, but the key can only run `deploy <sha>`: a forced command, no shell, no forwarding, a
root-owned script reached through one sudo rule. The script refuses any commit that is not on `origin/main`, restores the
previous commit if the update fails, and the pipeline pins the host's SSH key. Secrets live in a GitHub environment that
only `main` may use. Because the repository is public, this is what keeps pull requests and forks away from them.

Rolling back is the same workflow run by hand with an older commit. Migrations have no down step, so they must stay
additive.

Consequences: a push to `main` goes to production without a human step once CI is green. The safeguard is CI itself, which
now includes the browser tests, and the ordering. Anyone who can push to `main` can deploy, so push access is the control
to guard. See [operations.md](../operations.md#releasing).
