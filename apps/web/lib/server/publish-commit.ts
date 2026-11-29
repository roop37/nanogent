import "server-only";
import { DraftFilesSchema } from "@nanogent/core";
import { parentPath } from "../projects";
import { sessionWorkBranch } from "../workspace-commit";
import { blobHash, containsDraftCredential } from "./draft-patch";
import type { GitHubRepository, GitTreeEdit, github } from "./github";
import { HttpError } from "./guard";
import type { ProjectStore } from "./project-store";

function treeEdits(
  files: ReturnType<typeof DraftFilesSchema.parse>,
  tree: Awaited<ReturnType<ReturnType<typeof github>["gitTree"]>>,
) {
  const entries = new Map(tree.map((entry) => [entry.path, entry]));
  const edits: GitTreeEdit[] = [];
  for (const { path, text } of files) {
    const existing = entries.get(path);
    if (
      existing &&
      (existing.type !== "blob" || (existing.mode !== "100644" && existing.mode !== "100755"))
    )
      throw new HttpError(422, "The selected path is no longer a regular file on the work branch.");
    if (text === null) {
      if (existing)
        edits.push({
          path,
          mode: existing.mode === "100755" ? "100755" : "100644",
          type: "blob",
          sha: null,
        });
      continue;
    }
    const parent = parentPath(path);
    if (parent && entries.get(parent)?.type !== "tree")
      throw new HttpError(422, "A selected file’s folder is missing on the work branch.");
    if (existing?.sha === blobHash(text)) continue;
    edits.push({
      path,
      mode: existing?.mode === "100755" ? "100755" : "100644",
      type: "blob",
      content: text,
    });
  }
  return edits;
}

export async function pushPreparedCommit(
  store: Pick<ProjectStore, "withWorkBranchLock" | "pushDetails" | "reservePush" | "recordPush">,
  client: Pick<
    ReturnType<typeof github>,
    | "workHead"
    | "branchHead"
    | "gitCommit"
    | "gitTree"
    | "commitAuthor"
    | "createTree"
    | "createCommit"
    | "publishRef"
  >,
  repo: GitHubRepository,
  owner: string,
  projectId: string,
  sessionId: string,
  id: string,
) {
  return store.withWorkBranchLock(owner, projectId, sessionId, async () => {
    const { commit, latest } = await store.pushDetails(owner, sessionId, id);
    if (!commit) throw new HttpError(404, "Prepared commit not found.");
    const { workBranch, baseBranch, baseCommit } = commit;
    if (
      repo.private ||
      workBranch !== sessionWorkBranch(sessionId) ||
      workBranch === baseBranch ||
      workBranch === repo.default_branch
    )
      throw new HttpError(403, "Choose a separate work branch on a public project.");
    if (commit.pushedAt && commit.pushSha) return { sha: commit.pushSha, branch: workBranch };
    const head = () => client.workHead(repo.full_name, workBranch);
    const branchMoved = () =>
      new HttpError(
        409,
        "The GitHub work branch changed outside this push. Nanogent preserved the branch.",
      );
    const capture = async (sha: string) => {
      if (!(await store.recordPush(owner, sessionId, id, sha)))
        throw new HttpError(503, "Could not record the push. Retry to confirm the GitHub branch.");
      return { sha, branch: workBranch };
    };
    const remote = await head();
    if (commit.pushSha && remote === commit.pushSha) return capture(commit.pushSha);
    if (remote !== (latest?.pushSha ?? null)) throw branchMoved();
    if (latest && (latest.baseCommit !== baseCommit || latest.baseBranch !== baseBranch))
      throw new HttpError(
        409,
        "The work branch uses a different base. Review the work branch update and prepare a commit from the current base.",
      );
    if (latest && commit.draftVersion < latest.draftVersion)
      throw new HttpError(
        409,
        "This preparation predates a pushed draft. Review the current draft again.",
      );
    const checkBase = async () => {
      if ((await client.branchHead(repo.full_name, baseBranch)) !== baseCommit)
        throw new HttpError(
          409,
          "The GitHub base branch advanced. Pull its latest changes and prepare a new commit.",
        );
    };
    await checkBase();
    let sha = commit.pushSha;
    if (sha) {
      if ((commit.pushParent ?? null) !== remote) throw branchMoved();
    } else {
      const files = DraftFilesSchema.parse(commit.files);
      if (
        containsDraftCredential(commit.message) ||
        files.some(({ text }) => text !== null && containsDraftCredential(text))
      )
        throw new HttpError(422, "Remove credentials before publishing.");
      if (!commit.createdAt) throw new HttpError(502, "The preparation date is unavailable.");
      const parent = remote ?? baseCommit;
      const [baseTree, author] = await Promise.all([
        client.gitCommit(repo.full_name, parent),
        client.commitAuthor(),
      ]);
      const edits = treeEdits(files, await client.gitTree(repo.full_name, baseTree));
      if (!edits.length)
        throw new HttpError(409, "The selected changes are already on the work branch.");
      const tree = await client.createTree(repo.full_name, baseTree, edits);
      sha = await client.createCommit(repo.full_name, parent, tree, commit.message, {
        ...author,
        date: commit.createdAt.toISOString(),
      });
      if (!(await store.reservePush(owner, sessionId, id, sha, remote))) throw branchMoved();
    }
    await checkBase();
    if ((await head()) !== remote) throw branchMoved();
    try {
      await client.publishRef(repo.full_name, workBranch, sha, remote !== null);
    } catch (error) {
      if ((await head()) !== sha) throw error;
    }
    return capture(sha);
  });
}
