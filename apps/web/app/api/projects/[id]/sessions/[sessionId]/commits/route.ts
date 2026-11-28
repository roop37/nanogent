import { DraftTextSchema } from "@nanogent/core";
import { createTwoFilesPatch } from "diff";
import { z } from "zod";
import { getSession } from "@/lib/server/auth";
import { containsDraftCredential } from "@/lib/server/draft-patch";
import { HttpError, readJson, requireSameOrigin, requireUser } from "@/lib/server/guard";
import { authorizedProject, projectConfig, sessionSource } from "@/lib/server/project-runtime";
import { withProjectStore } from "@/lib/server/project-store";
import { type CommitPreview, prepareCommitSchema, sessionWorkBranch } from "@/lib/workspace-commit";

type Context = { params: Promise<{ id: string; sessionId: string }> };
const headers = { "Cache-Control": "private, no-store" };

async function access(context: Context) {
  const { id: owner } = requireUser(await getSession());
  const parsed = z.object({ id: z.uuid(), sessionId: z.uuid() }).safeParse(await context.params);
  const config = projectConfig();
  if (!parsed.success || !config) throw new HttpError(404, "Session not found.");
  const { id, sessionId } = parsed.data;
  const { client, repo } = await authorizedProject(owner, id, config);
  if (repo.private) throw new HttpError(403, "Preparing a commit requires a public project.");
  return { owner, id, sessionId, client, repo };
}

function failure(error: unknown) {
  return Response.json(
    { error: error instanceof HttpError ? error.message : "Could not prepare the commit." },
    { status: error instanceof HttpError ? error.status : 502, headers },
  );
}

export async function GET(_request: Request, context: Context) {
  try {
    const { owner, id, sessionId, client, repo } = await access(context);
    const draft = await withProjectStore((store) => store.workspace(owner, id, sessionId));
    if (!draft) throw new HttpError(404, "Session not found.");
    const files: CommitPreview["files"] = await Promise.all(
      draft.files.map(async ({ path, text }) => {
        const source = await sessionSource(client, repo.full_name, draft.commitSha, path);
        const before = source?.text ?? null;
        if (
          (source && !DraftTextSchema.safeParse(before).success) ||
          (before === null && text === null)
        )
          throw new HttpError(422, "A draft change has an unavailable base file.");
        const patch = createTwoFilesPatch(
          before === null ? "/dev/null" : `a/${path}`,
          text === null ? "/dev/null" : `b/${path}`,
          before ?? "",
          text ?? "",
          undefined,
          undefined,
          { timeout: 150 },
        );
        if (patch === undefined) throw new HttpError(422, "A file diff was too complex to review.");
        return {
          path,
          change: text === null ? "Deleted" : before === null ? "Added" : "Modified",
          patch,
        };
      }),
    );
    return Response.json(
      {
        base: draft.commitSha,
        version: draft.version,
        workBranch: sessionWorkBranch(sessionId),
        files,
      } satisfies CommitPreview,
      { headers },
    );
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request, context: Context) {
  try {
    requireSameOrigin(request);
    const input = prepareCommitSchema.safeParse(
      await readJson(
        request,
        48_000,
        "Choose files and enter a commit message.",
        "Commit selection is too large.",
      ),
    );
    if (!input.success)
      throw new HttpError(400, "Choose changed files and enter a valid commit message.");
    const { owner, id, sessionId } = await access(context);
    if (containsDraftCredential(input.data.message))
      throw new HttpError(422, "Remove credentials from the commit message.");
    const commit = await withProjectStore((store) =>
      store.prepareCommit(owner, id, sessionId, input.data),
    );
    if (!commit)
      throw new HttpError(
        409,
        "The draft changed. Reopen the commit review and select files again.",
      );
    return Response.json({ commit }, { headers });
  } catch (error) {
    return failure(error);
  }
}
