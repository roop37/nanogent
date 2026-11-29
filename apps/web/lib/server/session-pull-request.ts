import "server-only";
import { z } from "zod";
import { commitSha } from "../projects";
import { sessionWorkBranch } from "../workspace-commit";
import { containsDraftCredential } from "./draft-patch";
import type { GitHubPullRequest, GitHubRepository, github } from "./github";
import { HttpError } from "./guard";
import type { ProjectStore } from "./project-store";

export const pullRequestInput = z.strictObject({
  headSha: commitSha,
  baseSha: commitSha,
  title: z
    .string()
    .trim()
    .min(1)
    .max(256)
    .regex(/^[^\p{Cc}\p{Cs}]+$/u),
  body: z
    .string()
    .max(8000)
    .refine((text) => !/[\p{Cc}\p{Cs}]/u.test(text.replace(/[\n\r\t]/g, ""))),
  draft: z.boolean(),
});

type Target = {
  owner: string;
  projectId: string;
  sessionId: string;
  repo: GitHubRepository;
};
type PreviewClient = Pick<ReturnType<typeof github>, "workHead" | "branchHead">;

export async function previewPullRequest(
  store: Pick<ProjectStore, "session" | "latestPublished">,
  client: PreviewClient,
  { repo, owner, projectId, sessionId }: Target,
) {
  if (!(await store.session(owner, projectId, sessionId)))
    throw new HttpError(404, "Session not found.");
  if (repo.private) throw new HttpError(403, "Pull requests require a public project.");
  const published = await store.latestPublished(owner, sessionId);
  if (!published?.pushSha) throw new HttpError(409, "Push a commit before opening a pull request.");
  const { workBranch: head, baseBranch: base, pushSha, message } = published;
  if (head !== sessionWorkBranch(sessionId) || head === base || head === repo.default_branch)
    throw new HttpError(409, "The published branch is unavailable for review.");
  const [headSha, baseSha] = await Promise.all([
    client.workHead(repo.full_name, head),
    client.branchHead(repo.full_name, base),
  ]);
  if (headSha !== pushSha)
    throw new HttpError(409, "The GitHub work branch changed since Nanogent pushed it.");
  if (headSha === baseSha)
    throw new HttpError(409, "The work branch and base already point to the same commit.");
  return {
    head,
    base,
    headSha,
    baseSha,
    defaultTitle: message.split(/\r?\n/, 1)[0]?.trim().slice(0, 256) ?? "",
  };
}

export type PullRequestPreview = Awaited<ReturnType<typeof previewPullRequest>>;

export async function openSessionPullRequest(
  store: Pick<
    ProjectStore,
    "session" | "latestPublished" | "withWorkBranchLock" | "recordPullRequest"
  >,
  client: PreviewClient & Pick<ReturnType<typeof github>, "openPullRequests" | "createPullRequest">,
  target: Target,
  { headSha, baseSha, title, body, draft }: z.infer<typeof pullRequestInput>,
) {
  const { owner, projectId, sessionId, repo } = target;
  if (containsDraftCredential(title) || containsDraftCredential(body))
    throw new HttpError(422, "Remove credentials from the pull request before publishing.");
  return store.withWorkBranchLock(owner, projectId, sessionId, async () => {
    const review = await previewPullRequest(store, client, target);
    if (review.headSha !== headSha || review.baseSha !== baseSha)
      throw new HttpError(409, "A GitHub branch changed. Reopen the pull request review.");

    const { head, base } = review;
    const matches = (pull: GitHubPullRequest) =>
      pull.state === "open" &&
      pull.head.ref === head &&
      pull.head.repo?.id === repo.id &&
      pull.base.ref === base &&
      pull.base.repo.id === repo.id;
    const find = async () =>
      (await client.openPullRequests(repo.full_name, head, base)).find(matches);
    let pull = await find();
    let reused = !!pull;
    if (!pull) {
      try {
        pull = await client.createPullRequest(repo.full_name, head, base, { title, body, draft });
      } catch (error) {
        pull = await find().catch(() => undefined);
        if (!pull) throw error;
        reused = true;
      }
    }
    if (!matches(pull)) throw new HttpError(502, "GitHub returned a different pull request.");
    if (pull.head.sha !== headSha)
      throw new HttpError(
        409,
        `The work branch moved during review. Check pull request #${pull.number} on GitHub.`,
      );
    if (!(await store.recordPullRequest(owner, projectId, sessionId, pull.number)))
      throw new HttpError(503, "Could not save the pull request link. Retry to find it on GitHub.");
    return { number: pull.number, reused };
  });
}
