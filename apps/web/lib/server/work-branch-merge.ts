import "server-only";
import { DraftFilesSchema, DraftPathSchema, DraftTextSchema } from "@nanogent/core";
import { z } from "zod";
import { commitSha, parentPath } from "../projects";
import { mergeRecordId, sessionWorkBranch } from "../workspace-commit";
import { blobHash, containsDraftCredential } from "./draft-patch";
import type { GitHubRepository, GitTreeEdit, github } from "./github";
import { HttpError } from "./guard";
import { sessionSource } from "./project-runtime";
import type { ProjectStore } from "./project-store";

export const workBranchApproval = z.strictObject({
  head: commitSha,
  from: commitSha,
  to: commitSha,
  files: z
    .array(
      z.discriminatedUnion("choice", [
        z.strictObject({ path: DraftPathSchema, choice: z.literal("keep") }),
        z.strictObject({ path: DraftPathSchema, choice: z.literal("run") }),
        z.strictObject({ path: DraftPathSchema, choice: z.literal("edit"), text: DraftTextSchema }),
      ]),
    )
    .max(20),
});

type Client = ReturnType<typeof github>;
type Entry = Awaited<ReturnType<Client["gitTree"]>>[number];
type FileEntry = Entry & { mode: GitTreeEdit["mode"]; type: "blob" };
type Target = { owner: string; projectId: string; sessionId: string; repo: GitHubRepository };
type ReadStore = Pick<ProjectStore, "session" | "latestPublished" | "pendingWorkBranchMerge">;
type ReadClient = Pick<
  Client,
  "branchHead" | "workHead" | "isAhead" | "gitCommit" | "gitTree" | "content"
>;
const stale = () => new HttpError(409, "A GitHub branch changed. Reload the work branch review.");
const manual = () =>
  new HttpError(
    422,
    "This update contains a file or folder conflict that requires review on GitHub.",
  );

function regular(entry: Entry): entry is FileEntry {
  return entry.type === "blob" && (entry.mode === "100644" || entry.mode === "100755");
}

function same(left?: Entry, right?: Entry) {
  return left?.sha === right?.sha && left?.mode === right?.mode && left?.type === right?.type;
}

function workChanges(previous: Entry[], work: Entry[], incoming: Map<string, Entry>) {
  const before = new Map(previous.map((entry) => [entry.path, entry]));
  const after = new Map(work.map((entry) => [entry.path, entry]));
  const paths = new Set([...before.keys(), ...after.keys()]);
  const changes = [];
  for (const path of paths) {
    const start = before.get(path);
    const current = after.get(path);
    if (same(start, current) || (start?.type === "tree" && current?.type === "tree")) continue;
    if ((!start && current?.type === "tree") || (!current && start?.type === "tree")) continue;
    const proposed = incoming.get(path);
    if (same(current, proposed)) continue;
    if (
      !DraftPathSchema.safeParse(path).success ||
      (start && !regular(start)) ||
      (current && !regular(current)) ||
      (proposed && !regular(proposed))
    )
      throw manual();
    const parent = parentPath(path);
    if (current && parent && incoming.get(parent)?.type !== "tree") throw manual();
    const conflict = !same(start, proposed);
    changes.push({ path, start, current, proposed, conflict });
    if (changes.length > 100)
      throw new HttpError(422, "This work branch has too many changed files to update here.");
  }
  return changes;
}

async function readConflict(
  client: ReadClient,
  name: string,
  path: string,
  ref: string,
  entry?: FileEntry,
) {
  if (!entry) return null;
  const source = await sessionSource(client, name, ref, path);
  const text = DraftTextSchema.safeParse(source?.text);
  if (!text.success || blobHash(text.data) !== entry.sha || containsDraftCredential(text.data))
    throw manual();
  return text.data;
}

async function reviewWorkBranch(store: ReadStore, client: ReadClient, target: Target) {
  const { owner, projectId, sessionId, repo } = target;
  if (!(await store.session(owner, projectId, sessionId)))
    throw new HttpError(404, "Session not found.");
  if (repo.private) throw new HttpError(403, "Work branch updates require a public project.");
  const latest = await store.latestPublished(owner, sessionId);
  if (!latest?.pushSha) throw new HttpError(409, "Push a commit before updating this work branch.");
  const { workBranch, baseBranch, baseCommit: from, pushSha: head } = latest;
  if (
    workBranch !== sessionWorkBranch(sessionId) ||
    workBranch === baseBranch ||
    workBranch === repo.default_branch
  )
    throw new HttpError(409, "The published work branch is unavailable for review.");

  const workHead = () => client.workHead(repo.full_name, workBranch);
  const baseHead = () => client.branchHead(repo.full_name, baseBranch);
  const [remote, base] = await Promise.all([workHead(), baseHead()]);
  const pending =
    remote && remote !== head
      ? await store.pendingWorkBranchMerge(owner, sessionId, remote)
      : undefined;
  if (
    remote !== head &&
    (!pending ||
      pending.pushSha !== remote ||
      pending.pushParent !== head ||
      pending.workBranch !== workBranch ||
      pending.baseBranch !== baseBranch)
  )
    throw new HttpError(409, "The work branch changed outside Nanogent.");

  const to = pending?.baseCommit ?? base;
  const preview = { head, from, to, workBranch, baseBranch, recovering: !!pending };
  async function plan() {
    if (pending || from === to) return undefined;
    if (!(await client.isAhead(repo.full_name, from, to)))
      throw new HttpError(409, "The base branch history changed. Review it on GitHub.");
    const commitTree = (sha: string) => client.gitCommit(repo.full_name, sha);
    const [previousTree, workTree, incomingTree] = await Promise.all([
      commitTree(from),
      commitTree(head),
      commitTree(to),
    ]);
    const tree = (sha: string) => client.gitTree(repo.full_name, sha);
    const [previous, work, next] = await Promise.all([
      tree(previousTree),
      tree(workTree),
      tree(incomingTree),
    ]);
    const changes = workChanges(previous, work, new Map(next.map((entry) => [entry.path, entry])));
    const conflicts = changes.filter((change) => change.conflict);
    if (conflicts.length > 20)
      throw new HttpError(422, "There are too many conflicts to review here.");
    const conflictFiles = () =>
      Promise.all(
        conflicts.map(async ({ path, start, current, proposed }) => {
          const [before, work, base] = await Promise.all([
            readConflict(client, repo.full_name, path, from, start),
            readConflict(client, repo.full_name, path, head, current),
            readConflict(client, repo.full_name, path, to, proposed),
          ]);
          return {
            path,
            start: before,
            current: work,
            proposed: base,
            status: "conflict" as const,
          };
        }),
      );
    return { incomingTree, changes, conflicts, conflictFiles };
  }
  return { preview, latest, pending, workHead, baseHead, plan };
}

export async function previewWorkBranch(store: ReadStore, client: ReadClient, target: Target) {
  const review = await reviewWorkBranch(store, client, target);
  const plan = await review.plan();
  return { ...review.preview, files: plan ? await plan.conflictFiles() : [] };
}

export async function mergeWorkBranch(
  store: ReadStore &
    Pick<ProjectStore, "withWorkBranchLock" | "reserveWorkBranchMerge" | "recordPush">,
  client: ReadClient & Pick<Client, "createTree" | "createCommit" | "publishRef" | "commitAuthor">,
  target: Target,
  approval: z.infer<typeof workBranchApproval>,
) {
  const { owner, projectId, sessionId, repo } = target;
  return store.withWorkBranchLock(owner, projectId, sessionId, async () => {
    const review = await reviewWorkBranch(store, client, target);
    const { head, from, to, workBranch, baseBranch } = review.preview;
    if (approval.head !== head || approval.from !== from || approval.to !== to) throw stale();
    const capture = async (sha: string) => {
      if (!(await store.recordPush(owner, sessionId, mergeRecordId(sessionId, sha), sha)))
        throw new HttpError(503, "Could not record the update. Reopen the review to confirm it.");
      return { sha };
    };
    if (review.pending?.pushSha) return capture(review.pending.pushSha);

    const plan = await review.plan();
    if (!plan) return { sha: head };
    const choices = new Map(approval.files.map((file) => [file.path, file]));
    if (
      choices.size !== approval.files.length ||
      choices.size !== plan.conflicts.length ||
      plan.conflicts.some(({ path }) => !choices.has(path))
    )
      throw new HttpError(400, "Choose a resolution for every work branch conflict.");
    const edited = approval.files.flatMap((file) =>
      file.choice === "edit" ? [{ path: file.path, text: file.text }] : [],
    );
    if (
      !DraftFilesSchema.safeParse(edited).success ||
      edited.some(({ text }) => containsDraftCredential(text))
    )
      throw new HttpError(422, "Edited resolutions exceed the size limit or contain credentials.");

    await plan.conflictFiles();
    const edits = plan.changes.flatMap<GitTreeEdit>(({ path, current, proposed }) => {
      const choice = choices.get(path);
      if (choice?.choice === "run") return [];
      const mode = current?.mode ?? proposed?.mode ?? "100644";
      if (choice?.choice === "edit") return [{ path, mode, type: "blob", content: choice.text }];
      return [{ path, mode, type: "blob", sha: current?.sha ?? null }];
    });

    const [tree, author] = await Promise.all([
      edits.length
        ? client.createTree(repo.full_name, plan.incomingTree, edits)
        : plan.incomingTree,
      client.commitAuthor(),
    ]);
    const message = `Merge ${baseBranch} into work branch`;
    const createdAt = new Date();
    const sha = await client.createCommit(repo.full_name, [head, to], tree, message, {
      ...author,
      date: createdAt.toISOString(),
    });
    await store.reserveWorkBranchMerge({
      id: mergeRecordId(sessionId, sha),
      sessionId,
      ownerId: owner,
      workBranch,
      baseBranch,
      baseCommit: to,
      draftVersion: review.latest.draftVersion,
      message,
      files: [],
      pushSha: sha,
      pushParent: head,
      createdAt,
    });
    const [remote, base] = await Promise.all([review.workHead(), review.baseHead()]);
    if (remote !== head || base !== to) throw stale();
    try {
      await client.publishRef(repo.full_name, workBranch, sha, true);
    } catch (error) {
      if ((await review.workHead()) !== sha) throw error;
    }
    return capture(sha);
  });
}
