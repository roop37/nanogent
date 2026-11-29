# Roadmap

**Done**
- Workspace, tooling, CI, core contracts (run states, events, budgets, pricing).
- Local engine: Docker sandbox, agent loop, tools and permission policy, JSONL run store, `nanogent` CLI.
- Eval suite: 14 small tasks with hidden tests, grading in a fresh sandbox, `nanogent eval` report.
- Hosted execution on Vercel, Neon and our own runner. Production sign-in and a written task have been exercised.
  The dashboard supports live progress, cancellation and diff review. Daytona is an optional sandbox provider.
- New Run offers the configured Anthropic models and shows model pricing separately from the run budget.
- GitHub App connection and project import. Browse authorized repositories at a pinned default-branch commit.
- Start multiple independent runs from one project. Choose and pin a branch for file browsing and future runs.
- Open named project sessions in the header, reopen saved conversations and continue from recent tasks and results.
- Edit existing UTF-8 files in a session draft. Runs snapshot saved edits and show the draft version in patch review.
- Apply reviewed changes to existing text files. Preserve the draft and downloadable patch when versions conflict.
- Create, delete and rename UTF-8 files in an existing draft folder, and restore a deleted GitHub file.
- Resolve text-patch conflicts in the browser by keeping the draft, using the run result or editing merged text.
- Apply run patches that add or delete text files, including renames between existing folders.
- Pull GitHub branch updates in Source Control, preserving session edits and reviewing overlapping text changes.
- Review diffs and save the selected changes, message and base as a prepared work-branch commit.
- Explicitly publish a prepared commit to GitHub's work branch, with base and branch-head checks.
- Review and open a GitHub pull request from the published work branch.
- Merge an updated base into a published work branch and resolve overlapping text changes in Source Control.

**Next**
- Finish hosted verification with a verified patch, reload, cancellation, account isolation and 10 concurrent runs.
- Collect the first paired results from Nanogent and mini-SWE-agent on the dependency-backed baseline. Expand the
  suite with larger, multi-step repositories so results can distinguish harness and model changes.

**Repository workspace**
- Verify project branch selection on the deployed app.

**Model providers**
- Add a second provider with the same tool, verification and budget contracts. Validate it on the eval suite before
  enabling it for hosted runs.
- Let users choose a provider and then a model from the enabled catalog on each run, including workspace runs. Save
  both choices in run history and account for usage with that provider's pricing.

**After that**
- Grow the task suite to 50.
- Hardening: teams, quotas, cost tracking, alerts, audit log, secret handling, outbound network allowlist, cleanup jobs.
- Later ideas: custom tools, MCP, project memory and repo indexing. Each has to earn its place on the task suite.
