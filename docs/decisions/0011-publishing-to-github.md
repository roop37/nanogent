# 0011: Publishing is explicit, never forced, and never merges

Getting work onto GitHub takes separate, deliberate steps in the web app: prepare a commit, push it, open a pull request.
Nothing the agent does publishes anything; the agent has no such tools.

- **Prepare commit** freezes the selected files, message, base and work-branch name into an immutable record. Preparing the
  same thing twice returns the same record.
- **Push** creates a Git tree and commit and creates or fast-forwards the session's work branch (`nanogent/<session-id>`).
  It never forces, never touches the base or default branch, and re-checks both heads. A session-scoped advisory lock and a
  saved intended commit sha make an interrupted push safe to retry.
- **Pull request** is created from the work branch (optionally as a draft). Nanogent never merges it. An existing open pull
  request for the same branches is linked instead of duplicated.
- **Updating the work branch** from a newer base uses a merge commit and the same checks, with explicit choices for
  overlapping text.

Limits keep a commit reviewable: text only, 32 KiB per file, 20 files and 256 KiB in total, no paths into `.git`, `.env*`
or `node_modules`, regular files only. Private repositories are refused for all three actions.

Consequences: a human always decides what leaves Nanogent, and GitHub's own permissions and branch rules still apply.
The cost is more steps than a one-click "ship it".
