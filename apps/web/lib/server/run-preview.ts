import "server-only";
import { parseDiff } from "../diff";
import type { RunView } from "../types";

export function runPreview(
  result: RunView["result"],
  patch = result?.diff,
): Pick<RunView, "outcome" | "diffStat"> {
  const outcome = result?.summary.trim().replace(/\s+/g, " ").slice(0, 120);
  const files = patch ? parseDiff(patch) : [];
  return {
    ...(outcome && { outcome }),
    ...(files.length > 0 && {
      diffStat: files.reduce(
        (stat, file) => ({ added: stat.added + file.added, deleted: stat.deleted + file.deleted }),
        { added: 0, deleted: 0 },
      ),
    }),
  };
}
