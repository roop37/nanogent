# 0013: Measure the harness against mini-SWE-agent on the same fixtures

The 14 tasks in `evals/tasks` are small puzzles that current models solve almost every time, so they confirm the harness
works but cannot tell a better harness from a worse one. `evals/baseline` holds fixtures that need real dependencies:
locked npm packages are installed during setup, then the network is cut, then hidden tests grade the result.

The comparison is between harnesses, not models: each harness runs the same fixture and instruction with the same model id
and the same per-attempt budget, and both patches are graded by our verifier in a fresh sandbox. mini-SWE-agent (MIT) is the
reference because it is deliberately small. The comparison is run by a person; it costs money and is not part of CI.
`pnpm eval --check --tasks evals/baseline` verifies the fixtures themselves without any model calls.

Third-party fixture code and its licences are recorded in [THIRD_PARTY.md](../../THIRD_PARTY.md).

Consequences: results are only as good as the fixtures, and there are two so far. Growing the suite to tasks from real
repositories is still open on the [roadmap](../../ROADMAP.md).
