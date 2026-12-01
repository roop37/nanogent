# Repository workspace

How a signed-in user goes from a GitHub repository to a pull request. This is the part of the web app that sits on top
of runs: [architecture.md](architecture.md) describes how a single run executes, this describes what surrounds it.
Setup steps are in [operations.md](operations.md); the security model is in [security.md](security.md).

## Vocabulary

| Term | Meaning |
| --- | --- |
| Project | An imported GitHub repository, owned by one user, with a pinned branch and commit. |
| Session | A named conversation inside a project. It has a history of tasks and results, and one draft. |
| Draft | The session's versioned set of file edits (text files only) on top of the pinned commit. |
| Run | One execution of the agent. A session run starts from the pinned commit plus a snapshot of the draft. |
| Prepared commit | An immutable snapshot of selected draft files, a message and the base, ready to publish. |
| Work branch | `nanogent/<session-id>`, the branch a session publishes to. Never the base or default branch. |

## The flow

```mermaid
flowchart LR
  Connect[Connect GitHub] --> Import[Import project, pin branch]
  Import --> Session[Open session]
  Session --> Edit[Edit draft in the browser]
  Edit --> Run[Run against pin + draft snapshot]
  Run --> Patch[Review patch, apply to draft]
  Patch --> Prepare[Prepare commit]
  Prepare --> Push[Push to work branch]
  Push --> PR[Open pull request]
  Push --> Merge[Merge updated base into work branch]
  Session --> Pull[Pull base branch updates into draft]
```

Everything GitHub-facing runs in the web app on the user's own authorization. **The runner never sees a GitHub
credential.** It receives a public repository URL, a pinned commit and, optionally, a draft snapshot.

### 1. Connect and import

GitHub is connected with the GitHub App's user authorization (a separate OAuth flow after Neon sign-in, using PKCE; the
state and verifier travel in a short-lived cookie bound to the user). User and refresh tokens are stored encrypted in
Postgres, one row per owner (AES-256-GCM, key `NANOGENT_GITHUB_TOKEN_KEY`). GitHub rotates the refresh token on use, so
refreshes are serialised with a row lock. Disconnecting deletes the stored tokens and keeps the user's projects.

Import lists the repositories the user can reach through the app, re-checks each selected repository, and saves the
default branch and its head commit as the project's pin. The pair (owner, GitHub repository id) makes imports idempotent.
**Change branch** re-checks access, resolves the new head and updates branch and commit together, comparing the old pin to
catch a change made in another tab. Runs already started keep the commit they were started with.

File browsing shows UTF-8 text up to 128 KiB as plain text.

### 2. Sessions and runs

A session starts from the project's pin. Each run adds a task and its written result or patch to the session history.
A follow-up includes up to six recent completed replies (bounded in size) in the run spec. A partial unique index
allows **one active run per session**; each user can have three active runs overall and a daily cost budget.

Drafts store edits to existing text files, new files, deletions and same-folder renames, with a version number. Browser
saves compare the version first. When a run is submitted, the draft is copied to a **run snapshot** in the same
transaction that inserts the queued run. Snapshots are kept outside the run spec, event payloads and run-list responses.
The runner applies the snapshot after setup and after the network is cut, then records the workspace baseline, so the
resulting patch contains only the agent's changes.

### 3. Reviewing and applying a patch

On a completed run, **Apply to draft** re-checks ownership, GitHub access and the draft version captured at submission. It
resolves each file at the pinned commit, compares Git blob ids before and after, and saves all changes in one versioned
update. If the draft moved on, **Review conflict** shows the run result next to the current draft; the user keeps one
side or edits merged text. Patches can add, delete and rename text files. Binary patches stay downloadable only.

### 4. Source Control

| Action | What it does | Checks |
| --- | --- | --- |
| Review pull | Fast-forwards the session's base to the branch head on GitHub. | Compares old and new content of every drafted path; overlapping edits need an explicit choice; a rewritten branch needs manual review. |
| Prepare commit | Freezes selected files, message, base and work-branch name. | Row lock on the reviewed draft version; repeating it returns the same record. |
| Push | Creates a Git tree and commit and creates or fast-forwards the work branch. | Session-scoped advisory lock; base and work heads re-checked; no force push; the intended commit sha is saved first so an interrupted push can be confirmed on retry. |
| Open pull request | Creates the pull request from the work branch (optionally a draft). | Heads re-checked under the same lock; an existing open PR for the same branches is linked; head and base repository ids must match (no fork injection). Nanogent never merges it. |
| Merge and push | Brings new base commits into the published work branch with a merge commit. | Text conflicts need explicit choices; both refs re-checked; no force. |

Limits on what can be published: text files only, 32 KiB per file, 20 files and 256 KiB per commit. Paths may not contain
`..`, `.git`, `.env*`, `node_modules`, backslashes or control characters. Existing tree entries must be regular files
(symlinks, submodules and directories are refused). Draft text, commit messages and pull request text are screened for
credentials before publishing (see the known gaps in [security.md](security.md#known-gaps)).

## Public and private repositories

| | Public | Private |
| --- | --- | --- |
| Import and browse files | yes | yes |
| Start sessions and runs | yes | **no**: the runner would need a clone credential, which is deliberately not provided |
| Push, pull request, merge | yes | no |

Private repositories stay browse-only until sandbox isolation and setup-time network limits have been verified for them
(see [design.md](design.md#compute-and-security)).

## Where the code is

| Concern | Code (apps/web unless noted) | Migration |
| --- | --- | --- |
| GitHub connection, tokens | `lib/server/github-auth.ts`, `app/api/github/*` | 0002 |
| GitHub API access | `lib/server/github.ts` | |
| Projects, sessions, drafts, locks | `lib/server/project-store.ts`, `lib/server/project-runtime.ts`, `app/api/projects/*` | 0002 to 0005 |
| Draft patches and conflicts | `lib/server/draft-patch.ts`, `packages/core/src/draft.ts` | 0005 |
| Prepared commits and push | `lib/server/publish-commit.ts` | 0006, 0007 |
| Pull from base | `lib/server/session-pull.ts` | |
| Pull requests | `lib/server/session-pull-request.ts` | 0008 |
| Merge base into work branch | `lib/server/work-branch-merge.ts` | |
| Run snapshots reaching the sandbox | `apps/worker`, `packages/sandbox` | |

Decisions behind this are in [ADRs 0008 to 0011](decisions/).
