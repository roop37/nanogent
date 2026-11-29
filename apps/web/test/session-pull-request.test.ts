import { expect, it, vi } from "vitest";
import type { GitHubPullRequest } from "../lib/server/github";
import { openSessionPullRequest } from "../lib/server/session-pull-request";

const target = {
  owner: "owner",
  projectId: "project",
  sessionId: "session",
  repo: { id: "1", full_name: "example/notes", default_branch: "main", private: false },
};
const head = "nanogent/session";
const headSha = "1".repeat(40);
const baseSha = "2".repeat(40);
const approval = { headSha, baseSha, title: "Update notes", body: "Summary", draft: true };
const pull: GitHubPullRequest = {
  number: 42,
  state: "open",
  head: { ref: head, sha: headSha, repo: { id: target.repo.id } },
  base: { ref: "main", repo: { id: target.repo.id } },
};

function fixture() {
  const store = {
    session: async () => ({
      id: target.sessionId,
      projectId: target.projectId,
      name: "Notes",
      branch: "main",
      commitSha: baseSha,
    }),
    latestPublished: async () => ({
      baseBranch: "main",
      baseCommit: baseSha,
      draftVersion: 1,
      message: "Update notes",
      pushSha: headSha,
      workBranch: head,
    }),
    withWorkBranchLock: async <T>(
      _owner: string,
      _project: string,
      _session: string,
      work: () => Promise<T>,
    ) => work(),
    recordPullRequest: vi.fn(async () => true),
  };
  const client = {
    workHead: vi.fn(async () => headSha),
    branchHead: vi.fn(async () => baseSha),
    openPullRequests: vi.fn(async (): Promise<GitHubPullRequest[]> => []),
    createPullRequest: vi.fn(async () => pull),
  };
  return {
    client,
    store,
    open: () => openSessionPullRequest(store, client, target, approval),
  };
}

it("creates from the recorded head and target and ignores a matching fork branch", async () => {
  const { client, store, open } = fixture();
  client.openPullRequests.mockResolvedValueOnce([
    { ...pull, head: { ...pull.head, repo: { id: "2" } } },
  ]);
  expect(await open()).toEqual({ number: 42, reused: false });
  expect(client.createPullRequest).toHaveBeenCalledWith(target.repo.full_name, head, "main", {
    title: approval.title,
    body: approval.body,
    draft: true,
  });
  expect(store.recordPullRequest).toHaveBeenCalledWith("owner", "project", "session", 42);
});

it("links the matching pull request after an interrupted creation response", async () => {
  const { client, store, open } = fixture();
  client.openPullRequests.mockResolvedValueOnce([]).mockResolvedValueOnce([pull]);
  client.createPullRequest.mockRejectedValueOnce(new Error("Connection interrupted"));
  expect(await open()).toEqual({ number: 42, reused: true });
  expect(client.createPullRequest).toHaveBeenCalledTimes(1);
  expect(store.recordPullRequest).toHaveBeenCalledOnce();
});

it("rejects a moved base before attempting creation", async () => {
  const { client, store, open } = fixture();
  client.branchHead.mockResolvedValueOnce("3".repeat(40));
  await expect(open()).rejects.toMatchObject({ status: 409 });
  expect(client.createPullRequest).not.toHaveBeenCalled();
  expect(store.recordPullRequest).not.toHaveBeenCalled();
});
