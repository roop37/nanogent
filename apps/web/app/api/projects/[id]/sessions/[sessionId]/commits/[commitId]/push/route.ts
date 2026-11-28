import { z } from "zod";
import { getSession } from "@/lib/server/auth";
import { HttpError, requireSameOrigin, requireUser } from "@/lib/server/guard";
import { authorizedProject, projectConfig } from "@/lib/server/project-runtime";
import { withProjectStore } from "@/lib/server/project-store";
import { pushPreparedCommit } from "@/lib/server/publish-commit";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string; sessionId: string; commitId: string }> },
) {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    requireSameOrigin(request);
    const { id: owner } = requireUser(await getSession());
    const parsed = z
      .object({ id: z.uuid(), sessionId: z.uuid(), commitId: z.string().regex(/^[a-f0-9]{64}$/) })
      .safeParse(await context.params);
    const config = projectConfig();
    if (!parsed.success || !config) throw new HttpError(404, "Prepared commit not found.");
    const { id, sessionId, commitId } = parsed.data;
    const { client, repo } = await authorizedProject(owner, id, config);
    const publication = await withProjectStore((store) =>
      pushPreparedCommit(store, client, repo, owner, id, sessionId, commitId),
    );
    return Response.json(publication, { headers });
  } catch (error) {
    return Response.json(
      { error: error instanceof HttpError ? error.message : "Could not push the prepared commit." },
      { status: error instanceof HttpError ? error.status : 502, headers },
    );
  }
}
