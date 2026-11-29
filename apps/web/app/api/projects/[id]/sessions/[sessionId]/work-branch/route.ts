import { z } from "zod";
import { getSession } from "@/lib/server/auth";
import { HttpError, readJson, requireSameOrigin, requireUser } from "@/lib/server/guard";
import { authorizedProject, projectConfig } from "@/lib/server/project-runtime";
import { withProjectStore } from "@/lib/server/project-store";
import {
  mergeWorkBranch,
  previewWorkBranch,
  workBranchApproval,
} from "@/lib/server/work-branch-merge";

type Context = { params: Promise<{ id: string; sessionId: string }> };
const headers = { "Cache-Control": "private, no-store" };

async function authorize(context: Context) {
  const { id: owner } = requireUser(await getSession());
  const ids = z.object({ id: z.uuid(), sessionId: z.uuid() }).safeParse(await context.params);
  const config = projectConfig();
  if (!ids.success || !config) throw new HttpError(404, "Session not found.");
  const { id: projectId, sessionId } = ids.data;
  const { client, repo } = await authorizedProject(owner, projectId, config);
  return { client, target: { owner, projectId, sessionId, repo } };
}

function failure(error: unknown) {
  return Response.json(
    {
      error:
        error instanceof HttpError
          ? error.message
          : "Could not update the work branch. Reopen the review to check GitHub.",
    },
    { status: error instanceof HttpError ? error.status : 502, headers },
  );
}

export async function GET(_request: Request, context: Context) {
  try {
    const { client, target } = await authorize(context);
    const preview = await withProjectStore((store) => previewWorkBranch(store, client, target));
    return Response.json(preview, { headers });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request, context: Context) {
  try {
    requireSameOrigin(request);
    const { client, target } = await authorize(context);
    const input = workBranchApproval.safeParse(
      await readJson(
        request,
        1_700_000,
        "Review the work branch update first.",
        "The resolutions are too large.",
      ),
    );
    if (!input.success) throw new HttpError(400, "Enter valid work branch resolutions.");
    const result = await withProjectStore((store) =>
      mergeWorkBranch(store, client, target, input.data),
    );
    return Response.json(result, { headers });
  } catch (error) {
    return failure(error);
  }
}
