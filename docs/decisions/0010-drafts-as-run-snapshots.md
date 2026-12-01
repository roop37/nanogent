# 0010: Drafts are versioned and reach a run as a snapshot

Users can edit existing text files, add files, delete files and rename them within a folder before a run. These edits are a
**draft** attached to the session, with a version number. Saves in the browser compare the version first (optimistic
concurrency).

When a run is submitted, the draft is copied into a run snapshot in the same transaction that inserts the queued run.
Snapshots are kept out of the run spec, event payloads and run-list responses, which stay small and safe to show. The
runner applies the snapshot after setup and after the network is cut, then records the workspace baseline, so the run's
patch contains only the agent's own changes.

Applying a run's patch back to the draft re-checks ownership, GitHub access and the draft version, compares Git blob ids
before and after for each file, and saves all files in one versioned update. If the draft moved on, nothing is overwritten:
the user sees both sides and chooses. Text only; binary patches are download-only.

Consequences: edits are never merged silently, a run is always tied to one draft version, and a stale result can still be
reviewed. Bounds on size and file count keep a draft small enough to store in a row.
