# Roadmap

What is open. What already exists is summarised in the [README](README.md#status); security gaps are tracked in
[docs/security.md](docs/security.md#known-gaps).

## Now: verify what is built

- Hosted checks on the deployed app, written down once as a repeatable test: a verified patch, reload mid-run,
  cancellation, a second account unable to read the first account's runs, and ten runs at once without mixed-up state.
- Check branch selection on the deployed app, and the full path from a draft edit to a pull request on a real repository.
- Fix the known gaps in the security notes, starting with the credential patterns, GitHub token rotation and a key id for
  the token key.

## Next

- Paired results: run Nanogent and mini-SWE-agent on the dependency-backed fixtures in `evals/baseline` with the same
  model and budget, and publish the numbers.
- Grow the eval suite to tasks taken from real repositories and fixing commits (the current ones are too easy to tell harness
  changes apart), then to about 50.
- Live evals for the OpenAI and OpenRouter models in the configured catalogs. A provider stays off until they pass.
- Egress allowlist for the setup phase (package registries and git hosts only), replacing the host firewall's block of
  internal ranges.

## Later

- Run sessions on private repositories. Needs a clone credential on the runner side, verified isolation, setup-time
  network limits and cleanup, and a decision on what the model provider is allowed to see.
- Hardening: teams, quotas, cost tracking and alerts, an audit log, secret handling, scheduled cleanup jobs.
- Ideas, each of which has to earn its place on the eval suite: custom tools, MCP, project memory, repository indexing.
