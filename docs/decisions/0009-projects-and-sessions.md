# 0009: Projects pin a commit; sessions hold the conversation

A project is an imported repository with a pinned branch and commit. Runs start from the pin, not from whatever the branch
head is now, so a run is reproducible and a result can be reviewed against the code it saw. Changing the pin is explicit,
re-checks GitHub access, and does not affect runs already started.

A session is a named conversation inside a project. Each run adds a task and its result to the session. A follow-up sends
up to six recent completed replies, bounded in size, inside the run spec; the model context is rebuilt from the saved
history rather than from any live state.

The database enforces **one active run per session** with a partial unique index, on top of the per-user limits of three
active runs and a daily cost budget. Admission is serialised per user with an advisory lock.

Consequences: a session that falls behind its base needs an explicit pull (see [0010](0010-drafts-as-run-snapshots.md));
runs are independent, so two sessions never share a sandbox or working tree.
