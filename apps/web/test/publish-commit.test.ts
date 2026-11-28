import { expect, it, vi } from "vitest";
import type { CommitRow } from "../lib/server/project-store";
import { pushPreparedCommit } from "../lib/server/publish-commit";

const repo = { id: "1", full_name: "example/notes", default_branch: "main", private: false };
const owner = "owner";
const session = "session";
const prepared: CommitRow = {
  id: "prepared",
  ownerId: owner,
  sessionId: session,
  workBranch: "nanogent/session",
  baseBranch: "main",
  baseCommit: "1".repeat(40),
  draftVersion: 2,
  message: "Update guide",
  files: [{ path: "guide.txt", text: "reviewed text\n" }],
  createdAt: new Date("2026-01-01T00:00:00Z"),
};
const sha = "4".repeat(40);

function fixture(latest?: CommitRow) {
  const commit = { ...prepared };
  let head = latest?.pushSha ?? null;
  const store = {
    withWorkBranchLock: async <T>(
      _owner: string,
      _project: string,
      _session: string,
      work: () => Promise<T>,
    ) => work(),
    pushDetails: vi.fn(async () => ({ commit, ...(latest && { latest }) })),
    reservePush: vi.fn(
      async (
        _owner: string,
        _session: string,
        _id: string,
        value: string,
        parent: string | null,
      ) => {
        Object.assign(commit, { pushSha: value, pushParent: parent });
        return true;
      },
    ),
    recordPush: vi.fn(async () => {
      commit.pushedAt = new Date();
      return true;
    }),
  };
  const client = {
    workHead: vi.fn(async () => head),
    branchHead: vi.fn(async () => prepared.baseCommit),
    gitCommit: vi.fn(async () => "2".repeat(40)),
    gitTree: vi.fn(async () => [
      { path: "guide.txt", sha: "3".repeat(40), mode: "100755", type: "blob" },
    ]),
    commitAuthor: vi.fn(async () => ({
      name: "example",
      email: "1+example@users.noreply.github.com",
    })),
    createTree: vi.fn(async () => "5".repeat(40)),
    createCommit: vi.fn(async () => sha),
    publishRef: vi.fn(async (_repo: string, _branch: string, value: string, _exists: boolean) => {
      head = value;
    }),
  };
  return {
    store,
    client,
    push: () => pushPreparedCommit(store, client, repo, owner, "project", session, prepared.id),
  };
}

it("records the commit before publishing and confirms an interrupted reply", async () => {
  const { store, client, push } = fixture();
  const publish = client.publishRef.getMockImplementation();
  client.publishRef.mockImplementationOnce(async (...args) => {
    expect(store.reservePush).toHaveBeenCalledWith(owner, session, prepared.id, sha, null);
    await publish?.(...args);
    throw new Error("Connection ended");
  });
  expect(await push()).toEqual({ sha, branch: prepared.workBranch });
  expect(client.createTree).toHaveBeenCalledWith(repo.full_name, "2".repeat(40), [
    { path: "guide.txt", mode: "100755", type: "blob", content: "reviewed text\n" },
  ]);
  expect(await push()).toEqual({ sha, branch: prepared.workBranch });
  expect(client.publishRef).toHaveBeenCalledTimes(1);
});

it("fast-forwards a recorded work branch and stops if the base advanced", async () => {
  const parent = "a".repeat(40);
  const followup = fixture({ ...prepared, id: "first", pushSha: parent, pushedAt: new Date() });
  await followup.push();
  expect(followup.client.createCommit).toHaveBeenCalledWith(
    repo.full_name,
    parent,
    expect.any(String),
    prepared.message,
    expect.anything(),
  );
  expect(followup.client.publishRef).toHaveBeenCalledWith(
    repo.full_name,
    prepared.workBranch,
    sha,
    true,
  );
  const stale = fixture();
  stale.client.branchHead.mockResolvedValue("b".repeat(40));
  await expect(stale.push()).rejects.toMatchObject({ status: 409 });
  expect(stale.client.createTree).not.toHaveBeenCalled();
});

it("rejects an existing branch Nanogent did not publish", async () => {
  const { client, push } = fixture();
  client.workHead.mockResolvedValue("b".repeat(40));
  await expect(push()).rejects.toMatchObject({ status: 409 });
  expect(client.createTree).not.toHaveBeenCalled();
  expect(client.publishRef).not.toHaveBeenCalled();
});
