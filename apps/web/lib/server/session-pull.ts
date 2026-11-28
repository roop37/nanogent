import "server-only";
import { type DraftSnapshot, DraftTextSchema } from "@nanogent/core";
import { parentPath } from "../projects";
import { HttpError } from "./guard";
import type { sessionSource } from "./project-runtime";

export async function planSessionPull(
  files: DraftSnapshot["files"],
  from: string,
  to: string,
  read: (ref: string, path: string) => ReturnType<typeof sessionSource>,
) {
  return Promise.all(
    files.map(async ({ path, text: current }) => {
      const [previous, remote] = await Promise.all([read(from, path), read(to, path)]);
      const editable = (source: Awaited<ReturnType<typeof sessionSource>>) =>
        !source || DraftTextSchema.safeParse(source.text).success;
      if (!editable(previous) || !editable(remote))
        throw new HttpError(422, "A drafted path is no longer an editable text file on GitHub.");
      const start = previous?.text ?? null;
      const proposed = remote?.text ?? null;
      if (current !== null && !remote && !(await read(to, parentPath(path)))?.entries)
        throw new HttpError(422, "GitHub removed a folder that contains draft files.");
      return {
        path,
        start,
        current,
        proposed,
        conflict: proposed !== start && proposed !== current && current !== start,
      };
    }),
  );
}
