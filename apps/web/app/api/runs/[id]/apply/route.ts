import { DraftPathSchema, DraftTextSchema, DraftVersionSchema, RunIdSchema } from "@nanogent/core";
import { z } from "zod";
import { commitSha, parentPath } from "@/lib/projects";
import { getSession } from "@/lib/server/auth";
import {
  containsDraftCredential,
  draftPatchEdit,
  patchDraft,
  reviewDraftPatch,
} from "@/lib/server/draft-patch";
import { HttpError, readJson, requireSameOrigin, requireUser } from "@/lib/server/guard";
import { authorizedProject, projectConfig, sessionSource } from "@/lib/server/project-runtime";
import { withProjectStore } from "@/lib/server/project-store";
import { withBackend } from "@/lib/server/runtime";

type Context = { params: Promise<{ id: string }> };
const headers = { "Cache-Control": "private, no-store" };
const conflict = () =>
  new HttpError(
    409,
    "The draft has changed. Open the conflict review again to see the latest files.",
  );
const choices = z.strictObject({
  version: DraftVersionSchema,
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

async function access(context: Context, needSnapshot: boolean) {
  const user = requireUser(await getSession());
  const id = RunIdSchema.safeParse((await context.params).id);
  if (!id.success) throw new HttpError(404, "Task not found.");
  const result = await withBackend(async (backend) => {
    const run = await backend.get(user.id, id.data);
    if (!run?.projectId || !run.sessionId) throw new HttpError(404, "Session task not found.");
    if (run.state !== "completed" || !run.result?.diff)
      throw new HttpError(422, "This task has no completed patch to apply.");
    const version = DraftVersionSchema.safeParse(run.draftVersion);
    if (!version.success)
      throw new HttpError(422, "The task does not have a supported draft version.");
    const base = commitSha.safeParse(run.spec.repo.ref);
    if (!base.success) throw new HttpError(422, "The task does not have a saved base commit.");
    const snapshot =
      needSnapshot && version.data > 0
        ? await backend.draft?.(user.id, id.data)
        : { version: 0, files: [] };
    if (needSnapshot && snapshot?.version !== version.data)
      throw new HttpError(409, "The task’s original draft snapshot is unavailable.");
    return {
      projectId: run.projectId,
      sessionId: run.sessionId,
      patch: run.result.diff,
      version: version.data,
      base: base.data,
      snapshot,
    };
  });
  const { projectId, sessionId } = result;
  const config = projectConfig();
  if (!config) throw new HttpError(503, "GitHub connection is not configured.");
  const { client, repo } = await authorizedProject(user.id, projectId, config);
  if (repo.private) throw new HttpError(403, "Draft editing requires a public project.");
  const draft = await withProjectStore((store) => store.workspace(user.id, projectId, sessionId));
  if (!draft) throw new HttpError(404, "Session not found.");
  const sources = new Map<string, ReturnType<typeof sessionSource>>();
  const read = (ref: string, path: string) => {
    const key = `${ref}:${path}`;
    const existing = sources.get(key);
    if (existing) return existing;
    const pending = sessionSource(client, repo.full_name, ref, path);
    sources.set(key, pending);
    return pending;
  };
  const original = async (path: string) => (await read(result.base, path))?.text ?? null;
  const currentOriginal =
    result.base === draft.commitSha
      ? undefined
      : async (path: string) => {
          const source = await read(draft.commitSha, path);
          if (source && source.text === null)
            throw new HttpError(422, "A patch path is no longer an editable file.");
          return source?.text ?? null;
        };
  const canCreate = async (path: string) =>
    !(await read(draft.commitSha, path)) &&
    !!(await read(draft.commitSha, parentPath(path)))?.entries;
  return { ...result, owner: user.id, draft, original, currentOriginal, canCreate };
}

function errorResponse(error: unknown) {
  return Response.json(
    { error: error instanceof HttpError ? error.message : "Could not review or apply the patch." },
    { status: error instanceof HttpError ? error.status : 502, headers },
  );
}

export async function POST(request: Request, context: Context) {
  try {
    requireSameOrigin(request);
    const { owner, projectId, sessionId, patch, version, draft, original, canCreate, base } =
      await access(context, false);
    if (draft.version !== version || draft.commitSha !== base) throw conflict();
    const edits = await patchDraft(patch, draft, original, canCreate);
    const saved = await withProjectStore((store) =>
      store.saveDraftFiles(owner, projectId, sessionId, version, edits),
    );
    if (saved === undefined) throw conflict();
    return Response.json({ version: saved }, { headers });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function GET(_request: Request, context: Context) {
  try {
    const { patch, draft, original, snapshot, canCreate, currentOriginal } = await access(
      context,
      true,
    );
    if (!snapshot) throw conflict();
    const files = await reviewDraftPatch(
      patch,
      snapshot,
      draft,
      original,
      canCreate,
      currentOriginal,
    );
    return Response.json(
      {
        version: draft.version,
        files: files.map(({ path, start, current, proposed, status }) => ({
          path,
          start,
          current,
          proposed,
          status,
        })),
      },
      { headers },
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request, context: Context) {
  try {
    requireSameOrigin(request);
    const {
      owner,
      projectId,
      sessionId,
      patch,
      draft,
      original,
      snapshot,
      canCreate,
      currentOriginal,
    } = await access(context, true);
    const input = choices.safeParse(
      await readJson(
        request,
        1_400_000,
        "Choose how to resolve the patch.",
        "Patch resolution is too large.",
      ),
    );
    if (!input.success) throw new HttpError(400, "Choose valid resolutions for the patch files.");
    if (!snapshot || draft.version !== input.data.version) throw conflict();
    const review = (
      await reviewDraftPatch(patch, snapshot, draft, original, canCreate, currentOriginal)
    ).filter(({ status }) => status !== "applied");
    const byPath = new Map(input.data.files.map((file) => [file.path, file]));
    if (
      byPath.size !== input.data.files.length ||
      byPath.size !== review.length ||
      review.some(({ path }) => !byPath.has(path))
    )
      throw new HttpError(400, "Choose a resolution for each pending file.");
    const edits: ReturnType<typeof draftPatchEdit>[] = [];
    for (const { path, base, current, proposed } of review) {
      const resolution = byPath.get(path);
      if (!resolution || resolution.choice === "keep") continue;
      const text = resolution.choice === "edit" ? resolution.text : proposed;
      if (text !== null && containsDraftCredential(text))
        throw new HttpError(422, "Remove credentials before saving the resolution.");
      if (text === current) continue;
      if (text !== null && base === null && !(await canCreate(path)))
        throw new HttpError(422, "The resolution needs an editable file in an existing folder.");
      edits.push(draftPatchEdit(path, text, base));
    }
    const saved = edits.length
      ? await withProjectStore((store) =>
          store.saveDraftFiles(owner, projectId, sessionId, draft.version, edits),
        )
      : draft.version;
    if (saved === undefined) throw conflict();
    return Response.json({ version: saved, changed: edits.length > 0 }, { headers });
  } catch (error) {
    return errorResponse(error);
  }
}
