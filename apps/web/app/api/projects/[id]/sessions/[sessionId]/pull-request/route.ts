import { z } from "zod";
import { getSession } from "@/lib/server/auth";
import { HttpError, readJson, requireSameOrigin, requireUser } from "@/lib/server/guard";
import { authorizedProject, projectConfig } from "@/lib/server/project-runtime";
import { withProjectStore } from "@/lib/server/project-store";
import {
  openSessionPullRequest,
  previewPullRequest,
  pullRequestInput,
} from "@/lib/server/session-pull-request";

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
        error instanceof HttpError ? error.message : "Could not complete the pull request review.",
    },
    { status: error instanceof HttpError ? error.status : 502, headers },
  );
}

export async function GET(_request: Request, context: Context) {
  try {
    const { client, target } = await authorize(context);
    const preview = await withProjectStore((store) => previewPullRequest(store, client, target));
    return Response.json(preview, { headers });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request, context: Context) {
  try {
    requireSameOrigin(request);
    const { client, target } = await authorize(context);
    const input = pullRequestInput.safeParse(
      await readJson(
        request,
        50_000,
        "Review the pull request first.",
        "The pull request details are too large.",
      ),
    );
    if (!input.success)
      throw new HttpError(400, "Enter a valid pull request title and description.");
    const result = await withProjectStore((store) =>
      openSessionPullRequest(store, client, target, input.data),
    );
    return Response.json(result, { headers, status: result.reused ? 200 : 201 });
  } catch (error) {
    return failure(error);
  }
}
