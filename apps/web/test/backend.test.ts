import { createRunId, DEFAULT_LIMITS, RunSpecSchema } from "@nanogent/core";
import { connectPostgres, postgresSchema } from "@nanogent/store";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dockerAvailable, startPostgres } from "../../../packages/store/test/postgres";
import { createApi } from "../lib/server/api";
import { createBackend } from "../lib/server/backend";
import { type GitHubConfig, seal } from "../lib/server/github-auth";
import { connectionScope, createProjectStore } from "../lib/server/project-store";
import { settings } from "../lib/server/settings";
import { mergeRecordId } from "../lib/workspace-commit";

function spec(cost = 0.1) {
  return RunSpecSchema.parse({
    id: createRunId(),
    repo: { url: "https://github.com/example/calc" },
    task: "Fix addition",
    model: "claude-haiku-5-5",
    effort: "medium",
    limits: { ...DEFAULT_LIMITS, maxCostUsd: cost },
  });
}
describe.skipIf(!dockerAvailable)("web Postgres admission", () => {
  let pg: Awaited<ReturnType<typeof startPostgres>>;
  beforeAll(async () => {
    pg = await startPostgres();
  });
  afterAll(async () => {
    await pg?.stop();
  });
  it("reads owner-scoped live metrics", async () => {
    const owner = crypto.randomUUID();
    const run = spec();
    const backend = createBackend(pg.db);
    await backend.submit(run, owner);
    await pg.store.setState(run.id, "running");
    await pg.store.emit(run.id, {
      type: "model.response",
      data: {
        messageId: "test",
        model: run.model,
        usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, costUsd: 0.02 },
      },
    });
    await pg.store.emit(run.id, {
      type: "tool.call",
      data: { toolCallId: "test", name: "bash", risk: "exec", input: { command: "npm test" } },
    });
    expect(await backend.get(crypto.randomUUID(), run.id)).toBeUndefined();
    expect(await backend.list(crypto.randomUUID())).toEqual([]);
    const view = await backend.get(owner, run.id);
    expect(view?.progress).toEqual({ turns: 1, toolCalls: 1, costUsd: 0.02 });
    expect(view).not.toHaveProperty("ownerId");
    expect((await backend.list(owner))[0]?.spec.id).toBe(run.id);
    expect(await backend.allowance(owner)).toEqual({ activeCount: 1, charged: 0.1 });
  });
  it("counts terminal event cost without a result and keeps old active budgets reserved", async () => {
    const owner = crypto.randomUUID();
    const backend = createBackend(pg.db);
    const pending = spec(0.4);
    await backend.submit(pending, owner);
    await pg.pool.query(
      "update runs set created_at=now()-interval '2 days', updated_at=now()-interval '2 days' where id=$1",
      [pending.id],
    );
    const terminal = spec();
    await backend.submit(terminal, owner);
    await pg.store.setState(terminal.id, "running");
    await pg.store.emit(terminal.id, {
      type: "model.response",
      data: {
        messageId: "test",
        model: terminal.model,
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, costUsd: 0.2 },
      },
    });
    await pg.store.setState(terminal.id, "failed");
    expect(await backend.allowance(owner)).toEqual({ activeCount: 1, charged: 0.6 });
    await pg.pool.query("update runs set updated_at=now()-interval '2 days' where id=$1", [
      terminal.id,
    ]);
    expect(await backend.allowance(owner)).toEqual({ activeCount: 1, charged: 0.4 });
  });
  it("checks more than the latest 100 displayed rows", async () => {
    const owner = crypto.randomUUID();
    const backend = createBackend(pg.db);
    for (let i = 0; i < 101; i++) {
      const run = spec(0.01);
      await pg.store.create(run, { ownerId: owner });
    }
    expect(await backend.allowance(owner)).toEqual({ activeCount: 101, charged: 1.01 });
    expect(await backend.list(owner)).toHaveLength(100);
  });
  it("serializes competing submissions from separate database pools", async () => {
    const owner = crypto.randomUUID();
    const other = connectPostgres(pg.url);
    try {
      const backends = [createBackend(pg.db), createBackend(other.db)];
      const responses = await Promise.all(
        backends.map((backend) =>
          createApi({
            session: async () => ({ user: { id: owner } }),
            settings: () => settings({}),
            withBackend: async (work) => work(backend),
          })(
            "submit",
            new Request("http://localhost/api/runs", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                repoUrl: "https://github.com/example/calc",
                task: "Fix addition",
                maxCostUsd: 0.6,
              }),
            }),
          ),
        ),
      );
      expect(responses.map((r) => r.status).sort()).toEqual([202, 429]);
      expect(await backends[0]?.allowance(owner)).toEqual({ activeCount: 1, charged: 0.6 });
    } finally {
      await other.pool.end();
    }
  });

  it("isolates project imports and connections by owner and preserves the pinned commit on retry", async () => {
    const owner = crypto.randomUUID();
    const other = crypto.randomUUID();
    const store = createProjectStore(pg.db);
    const first = {
      installationId: "7",
      repositoryId: "21",
      fullName: "example/calc",
      branch: "main",
      commitSha: "a".repeat(40),
    };
    await store.save(owner, [first]);
    const [saved] = await store.list(owner);
    expect(saved).toMatchObject(first);
    if (!saved) throw new Error("Expected a project");
    await store.save(owner, [{ ...first, commitSha: "b".repeat(40) }]);
    await store.save(other, [first]);
    expect(await store.list(owner)).toEqual([saved]);
    expect(await store.get(other, saved.id)).toBeUndefined();
    expect(await store.list(other)).toHaveLength(1);

    const backend = createBackend(pg.db);
    const firstSession = spec();
    const secondSession = spec();
    await backend.submit(firstSession, owner, saved.id);
    await backend.submit(secondSession, owner, saved.id);
    await backend.submit(spec(), owner);
    const sessions = await backend.list(owner, saved.id);
    expect(sessions).toHaveLength(2);
    expect(sessions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ spec: firstSession, projectId: saved.id }),
        expect.objectContaining({ spec: secondSession, projectId: saved.id }),
      ]),
    );
    expect(await backend.list(other, saved.id)).toEqual([]);
    await expect(backend.submit(spec(), other, saved.id)).rejects.toThrow("Project not found");

    const config: GitHubConfig = {
      slug: "fixture",
      clientId: "fixture",
      clientSecret: "fixture",
      origin: "https://example.invalid",
      key: Buffer.alloc(32),
    };
    await store.connect({
      ownerId: owner,
      login: "example",
      expiresAt: new Date(Date.now() + 3_600_000),
      credentials: seal(config.key, connectionScope(owner), {
        access: "fixture_access",
        refresh: "fixture_refresh",
      }),
    });
    expect(await store.access(owner, config)).toEqual({
      login: "example",
      token: "fixture_access",
    });
    expect(await store.access(other, config)).toBeNull();
    await store.disconnect(owner);
    expect(await store.access(owner, config)).toBeNull();
    expect(await store.get(owner, saved.id)).toEqual(saved);
    const changed = { branch: "feature/docs", commitSha: "b".repeat(40) };
    const expected = { branch: saved.branch, commitSha: saved.commitSha };
    expect(await store.updatePin(other, saved.id, expected, changed)).toBe(false);
    expect(await store.updatePin(owner, saved.id, expected, changed)).toBe(true);
    expect(await store.updatePin(owner, saved.id, expected, expected)).toBe(false);
    expect(await store.get(owner, saved.id)).toEqual({ ...saved, ...changed });

    expect(await store.createSession(other, saved.id, "Foreign")).toBeUndefined();
    const named = await store.createSession(owner, saved.id, "Documentation");
    if (!named) throw new Error("Expected a session");
    expect(named).toMatchObject({ ...changed, name: "Documentation", projectId: saved.id });
    expect(await store.sessions(other, saved.id)).toEqual([]);
    expect(await store.session(other, saved.id, named.id)).toBeUndefined();
    expect(await store.sessions(owner, saved.id)).toEqual([named]);
    const draftId = [owner, saved.id, named.id] as const;
    const edit = { version: 0, path: "README.md", text: "Draft one\n" };
    expect(await store.saveDraftFile(other, saved.id, named.id, edit)).toBeUndefined();
    expect(await store.saveDraftFile(...draftId, edit)).toBe(1);
    expect(await store.saveDraftFile(...draftId, edit)).toBeUndefined();
    const sessionSpec = () => ({
      ...spec(),
      repo: { url: "https://github.com/example/calc", ref: named.commitSha },
    });
    const initial = sessionSpec();
    await backend.submit(initial, owner, saved.id, named.id);
    expect(
      await store.saveDraftFile(...draftId, { ...edit, version: 1, text: "Draft two\n" }),
    ).toBe(2);
    expect(await pg.store.draft(initial.id)).toEqual({
      version: 1,
      files: [{ path: edit.path, text: edit.text }],
    });
    expect(await backend.draft?.(owner, initial.id)).toEqual(await pg.store.draft(initial.id));
    expect(await backend.draft?.(other, initial.id)).toBeUndefined();
    expect(await backend.get(owner, initial.id)).toMatchObject({
      draftVersion: 1,
      draftChanged: true,
    });
    expect(
      await store.saveDraftFiles(...draftId, 1, [
        { path: "README.md", text: "Old patch" },
        { path: "docs.md", text: "Old addition" },
      ]),
    ).toBeUndefined();
    expect(await store.draft(...draftId)).toEqual({
      version: 2,
      files: [{ path: "README.md", text: "Draft two\n" }],
    });
    await expect(backend.submit(sessionSpec(), owner, saved.id, named.id)).rejects.toThrow();
    await expect(backend.submit(spec(), other, saved.id, named.id)).rejects.toThrow(
      "Session not found",
    );
    await backend.cancel(initial.id);
    const next = {
      ...sessionSpec(),
      conversation: [{ task: "First task", answer: "First result." }],
    };
    await backend.submit(next, owner, saved.id, named.id);
    expect(await backend.list(owner, saved.id, named.id)).toMatchObject([
      { spec: next, sessionId: named.id },
      { spec: initial, sessionId: named.id },
    ]);
    expect(
      await store.saveDraftFiles(...draftId, 2, [
        { path: "README.md", text: null, deleted: true },
        { path: "GUIDE.md", text: "Draft two\n" },
      ]),
    ).toBe(3);
    expect(await store.draft(...draftId)).toEqual({
      version: 3,
      files: [
        { path: "README.md", text: null },
        { path: "GUIDE.md", text: "Draft two\n" },
      ],
    });
    expect(await pg.store.draft(next.id)).toEqual({
      version: 2,
      files: [{ path: "README.md", text: "Draft two\n" }],
    });
    const toPrepare = {
      version: 3,
      base: named.commitSha,
      message: "Update the guide",
      paths: ["GUIDE.md"],
    };
    expect(await store.prepareCommit(other, saved.id, named.id, toPrepare)).toBeUndefined();
    const [prepared, retry] = await Promise.all([
      store.prepareCommit(...draftId, toPrepare),
      store.prepareCommit(...draftId, toPrepare),
    ]);
    if (!prepared) throw new Error("Expected a prepared commit");
    expect(retry).toEqual(prepared);
    expect(prepared).toMatchObject({
      baseCommit: named.commitSha,
      workBranch: `nanogent/${named.id}`,
      fileCount: 1,
    });
    expect(await store.preparedCommits(...draftId)).toEqual([prepared]);
    expect(await store.preparedCommits(other, saved.id, named.id)).toEqual([]);
    const incoming = "c".repeat(40);
    expect(
      await store.advanceDraft(other, saved.id, named.id, 3, named.commitSha, incoming, []),
    ).toBeUndefined();
    expect(
      await store.advanceDraft(owner, saved.id, named.id, 2, named.commitSha, incoming, []),
    ).toBeUndefined();
    expect(
      await store.advanceDraft(owner, saved.id, named.id, 3, named.commitSha, incoming, []),
    ).toBe(4);
    expect(await store.workspace(owner, saved.id, named.id)).toMatchObject({
      version: 4,
      commitSha: incoming,
      files: [],
    });
    expect(
      await store.prepareCommit(...draftId, { ...toPrepare, message: "Old draft" }),
    ).toBeUndefined();
    expect(await store.prepareCommit(...draftId, toPrepare)).toEqual(prepared);
    const [archived] = await pg.db
      .select()
      .from(postgresSchema.preparedCommits)
      .where(eq(postgresSchema.preparedCommits.id, prepared.id));
    expect(archived?.files).toEqual([{ path: "GUIDE.md", text: "Draft two\n" }]);
    await expect(backend.submit(sessionSpec(), owner, saved.id, named.id)).rejects.toThrow(
      "session base changed",
    );
    expect((await backend.get(owner, next.id))?.spec.repo.ref).toBe(named.commitSha);
    const pushed = "e".repeat(40);
    await store.withWorkBranchLock(...draftId, async () => {
      await expect(store.withWorkBranchLock(...draftId, async () => {})).rejects.toMatchObject({
        status: 409,
      });
      expect(await store.reservePush(other, named.id, prepared.id, pushed, null)).toBe(false);
      expect(await store.reservePush(owner, named.id, prepared.id, pushed, null)).toBe(true);
      expect(await store.recordPush(owner, named.id, prepared.id, pushed)).toBe(true);
    });
    expect(await store.preparedCommits(...draftId)).toEqual([{ ...prepared, pushedSha: pushed }]);
    expect((await store.latestPublished(owner, named.id))?.pushSha).toBe(pushed);
    expect(await store.recordPullRequest(other, saved.id, named.id, 42)).toBe(false);
    expect(await store.recordPullRequest(...draftId, 42)).toBe(true);
    expect((await store.session(...draftId))?.pullRequestNumber).toBe(42);
    const mergeSha = "f".repeat(40);
    const mergeId = mergeRecordId(named.id, mergeSha);
    await store.withWorkBranchLock(...draftId, async () => {
      const reservation = {
        id: mergeId,
        sessionId: named.id,
        ownerId: owner,
        baseBranch: prepared.baseBranch,
        workBranch: prepared.workBranch,
        baseCommit: incoming,
        draftVersion: prepared.draftVersion,
        files: [],
        message: "Merge updated base",
        pushParent: pushed,
        pushSha: mergeSha,
      };
      await store.reserveWorkBranchMerge(reservation);
      await store.reserveWorkBranchMerge(reservation);
      expect(await store.pendingWorkBranchMerge(other, named.id, mergeSha)).toBeUndefined();
      expect(await store.pendingWorkBranchMerge(owner, named.id, mergeSha)).toMatchObject({
        baseCommit: incoming,
        pushParent: pushed,
      });
      expect((await store.latestPublished(owner, named.id))?.pushSha).toBe(pushed);
      expect(await store.recordPush(owner, named.id, mergeId, mergeSha)).toBe(true);
    });
    expect(await store.pendingWorkBranchMerge(owner, named.id, mergeSha)).toBeUndefined();
    expect(await store.latestPublished(owner, named.id)).toMatchObject({
      baseCommit: incoming,
      pushSha: mergeSha,
    });
    expect(await store.preparedCommits(...draftId)).toEqual([{ ...prepared, pushedSha: pushed }]);
    expect(await store.workspace(...draftId)).toMatchObject({ version: 4, files: [] });
  });
});
