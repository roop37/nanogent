import { expect, it, vi } from "vitest";
import { blobHash } from "../lib/server/draft-patch";
import type { CommitRow } from "../lib/server/project-store";
import { mergeWorkBranch, previewWorkBranch } from "../lib/server/work-branch-merge";

const from = "1".repeat(40);
const head = "2".repeat(40);
const to = "3".repeat(40);
const merged = "4".repeat(40);
const repo = { id: "1", full_name: "example/notes", default_branch: "main", private: false };
const target = { repo, owner: "owner", projectId: "project", sessionId: "session" };
const branch = "nanogent/session";
const path = "README.md";

function entry(path: string, text: string, mode = "100644") {
  return { path, mode, type: "blob", sha: blobHash(text) };
}

function fixture() {
  let remote = head;
  let pending: CommitRow | undefined;
  const store = {
    session: async () => ({
      id: "session",
      name: "Notes",
      projectId: "project",
      branch: "main",
      commitSha: from,
    }),
    latestPublished: async () => ({
      pushSha: head,
      baseCommit: from,
      baseBranch: "main",
      workBranch: branch,
      draftVersion: 1,
      message: "Update notes",
    }),
    pendingWorkBranchMerge: async (_owner: string, _id: string, sha: string) =>
      pending?.pushSha === sha ? pending : undefined,
    withWorkBranchLock: async <T>(
      _owner: string,
      _project: string,
      _session: string,
      action: () => Promise<T>,
    ) => action(),
    reserveWorkBranchMerge: vi.fn(async (row: CommitRow) => {
      pending = row;
    }),
    recordPush: vi.fn(async () => true),
  };
  const tree = new Map([
    [from, [entry(path, "start")]],
    [head, [entry(path, "work"), entry("script.sh", "echo hello", "100755")]],
    [to, [entry(path, "base"), entry("upstream.md", "new file")]],
  ]);
  const text = new Map([
    [from, "start"],
    [head, "work"],
    [to, "base"],
  ]);
  const client = {
    workHead: vi.fn(async () => remote),
    branchHead: vi.fn(async () => to),
    isAhead: vi.fn(async () => true),
    gitCommit: vi.fn(async (_repo: string, sha: string) => sha),
    gitTree: vi.fn(async (_repo: string, sha: string) => tree.get(sha) ?? []),
    content: vi.fn(async (_repo: string, sha: string) => ({
      entries: null,
      text: text.get(sha) ?? null,
    })),
    createTree: vi.fn(async () => "5".repeat(40)),
    commitAuthor: vi.fn(async () => ({
      name: "example",
      email: "example@users.noreply.github.com",
    })),
    createCommit: vi.fn(async () => merged),
    publishRef: vi.fn(async (_repo: string, _branch: string, sha: string) => {
      remote = sha;
    }),
  };
  const approval = { head, from, to, files: [{ path, choice: "edit" as const, text: "merged" }] };
  return {
    store,
    client,
    approval,
    tree,
    review: () => previewWorkBranch(store, client, target),
    merge: () => mergeWorkBranch(store, client, target, approval),
  };
}

it("retains upstream files, reapplies independent work, and merges the approved text", async () => {
  const { store, client, review, merge } = fixture();
  expect(await review()).toMatchObject({
    head,
    from,
    to,
    files: [{ path, start: "start", current: "work", proposed: "base" }],
  });
  expect(client.createCommit).not.toHaveBeenCalled();
  expect(await merge()).toEqual({ sha: merged });
  expect(client.createTree).toHaveBeenCalledWith(repo.full_name, to, [
    { path, mode: "100644", type: "blob", content: "merged" },
    { path: "script.sh", mode: "100755", type: "blob", sha: blobHash("echo hello") },
  ]);
  expect(client.createCommit).toHaveBeenCalledWith(
    repo.full_name,
    [head, to],
    "5".repeat(40),
    "Merge main into work branch",
    expect.anything(),
  );
  expect(client.publishRef).toHaveBeenCalledWith(repo.full_name, branch, merged, true);
  expect(store.reserveWorkBranchMerge).toHaveBeenCalledBefore(client.publishRef);
});

it("reopens the reservation if GitHub updated the ref before it could be recorded", async () => {
  const { store, client, review, merge } = fixture();
  store.recordPush.mockResolvedValueOnce(false);
  await expect(merge()).rejects.toMatchObject({ status: 503 });
  expect(await review()).toMatchObject({ recovering: true, files: [] });
  expect(await merge()).toEqual({ sha: merged });
  expect(client.publishRef).toHaveBeenCalledTimes(1);
});

it("stops before the ref write when the base advances during the operation", async () => {
  const { client, merge } = fixture();
  client.branchHead.mockResolvedValueOnce(to).mockResolvedValueOnce("6".repeat(40));
  await expect(merge()).rejects.toMatchObject({ status: 409 });
  expect(client.publishRef).not.toHaveBeenCalled();
});

it("preserves both branches if a work file is now an upstream directory", async () => {
  const { client, tree, review } = fixture();
  tree.set(to, [{ path, type: "tree", mode: "040000", sha: "6".repeat(40) }]);
  await expect(review()).rejects.toMatchObject({ status: 422 });
  expect(client.publishRef).not.toHaveBeenCalled();
});
