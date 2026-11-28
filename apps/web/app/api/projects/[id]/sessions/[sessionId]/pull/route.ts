import {
  DraftFilesSchema,
  DraftPathSchema,
  DraftTextSchema,
  DraftVersionSchema,
} from "@nanogent/core";
import { z } from "zod";
import { commitSha } from "@/lib/projects";
import { getSession } from "@/lib/server/auth";
import { containsDraftCredential } from "@/lib/server/draft-patch";
import { HttpError, readJson, requireSameOrigin, requireUser } from "@/lib/server/guard";
import { authorizedProject, projectConfig, sessionSource } from "@/lib/server/project-runtime";
import { withProjectStore } from "@/lib/server/project-store";
import { planSessionPull } from "@/lib/server/session-pull";

type Context = { params: Promise<{ id: string; sessionId: string }> };
const headers = { "Cache-Control": "private, no-store" };
const stale = () =>
  new HttpError(409, "The draft or GitHub branch changed. Reload the pull preview.");
const input = z.strictObject({
  version: DraftVersionSchema,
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

async function preview(context: Context) {
  const user = requireUser(await getSession());
  const ids = z.object({ id: z.uuid(), sessionId: z.uuid() }).safeParse(await context.params);
  const config = projectConfig();
  if (!ids.success || !config) throw new HttpError(404, "Session not found.");
  const { id, sessionId } = ids.data;
  const draft = await withProjectStore((store) => store.workspace(user.id, id, sessionId));
  if (!draft) throw new HttpError(404, "Session not found.");
  const { client, repo } = await authorizedProject(user.id, id, config);
  if (repo.private) throw new HttpError(403, "Pulling into drafts requires a public project.");
  const head = () => client.branchHead(repo.full_name, draft.branch);
  const to = await head();
  const from = draft.commitSha;
  const plans = async () => {
    if (from === to) return [];
    if (!(await client.isAhead(repo.full_name, from, to)))
      throw new HttpError(
        409,
        "GitHub changed this branch’s history. Start a new session from the updated branch.",
      );
    const cache = new Map<string, ReturnType<typeof sessionSource>>();
    return planSessionPull(draft.files, from, to, (ref, path) => {
      const key = `${ref}:${path}`;
      const existing = cache.get(key);
      if (existing) return existing;
      const pending = sessionSource(client, repo.full_name, ref, path);
      cache.set(key, pending);
      return pending;
    });
  };
  return { owner: user.id, id, sessionId, from, to, version: draft.version, plans, head };
}

function failure(error: unknown) {
  return Response.json(
    { error: error instanceof HttpError ? error.message : "Could not pull from GitHub." },
    { status: error instanceof HttpError ? error.status : 502, headers },
  );
}

export async function GET(_request: Request, context: Context) {
  try {
    const { plans, from, to, version } = await preview(context);
    const files = (await plans())
      .filter(({ conflict }) => conflict)
      .map(({ path, start, current, proposed }) => ({
        path,
        start,
        current,
        proposed,
        status: "conflict",
      }));
    return Response.json({ from, to, version, files }, { headers });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request, context: Context) {
  try {
    requireSameOrigin(request);
    const pull = await preview(context);
    const parsed = input.safeParse(
      await readJson(
        request,
        1_400_000,
        "Review the pull before saving.",
        "The pull resolution is too large.",
      ),
    );
    if (!parsed.success) throw new HttpError(400, "Choose valid resolutions for the pull.");
    const { from, to, version, files } = parsed.data;
    if (from !== pull.from || to !== pull.to || version !== pull.version) throw stale();
    if (from === to) return Response.json({ version, changed: false }, { headers });
    const plans = await pull.plans();
    const choices = new Map(files.map((file) => [file.path, file]));
    const pending = plans.filter(({ conflict }) => conflict);
    if (
      choices.size !== files.length ||
      choices.size !== pending.length ||
      pending.some(({ path }) => !choices.has(path))
    )
      throw new HttpError(400, "Choose a resolution for each conflicting file.");
    const overlay = plans.flatMap(({ path, start, current, proposed }) => {
      const choice = choices.get(path);
      const text =
        choice?.choice === "edit"
          ? choice.text
          : choice?.choice === "run" || current === start
            ? proposed
            : current;
      if (text === proposed) return [];
      if (text !== null && containsDraftCredential(text))
        throw new HttpError(422, "Remove credentials before saving the resolution.");
      return [{ path, text }];
    });
    if (!DraftFilesSchema.safeParse(overlay).success)
      throw new HttpError(422, "The merged draft exceeds the file or size limit.");
    if ((await pull.head()) !== to) throw stale();
    const updated = await withProjectStore((store) =>
      store.advanceDraft(pull.owner, pull.id, pull.sessionId, version, from, to, overlay),
    );
    if (updated === undefined) throw stale();
    return Response.json({ version: updated, changed: true }, { headers });
  } catch (error) {
    return failure(error);
  }
}
