import "server-only";
import { createHash } from "node:crypto";
import {
  DraftPathSchema,
  type DraftSnapshot,
  DraftTextSchema,
  MAX_DRAFT_FILE_BYTES,
  redact,
} from "@nanogent/core";
import { applyPatch, parsePatch } from "diff";
import { HttpError } from "./guard";

export function containsDraftCredential(text: string) {
  return redact(text) !== text || /postgres(?:ql)?:\/\/[^\s@]*:[^\s@]+@/i.test(text);
}

export function blobHash(text: string) {
  return createHash("sha1")
    .update(`blob ${Buffer.byteLength(text)}\0`)
    .update(text)
    .digest("hex");
}

function parseTextPatch(patch: string) {
  const unsupported = () =>
    new HttpError(422, "Apply needs a complete text patch. Download this patch for manual review.");
  if (
    !patch.startsWith("diff --git ") ||
    !patch.endsWith("\n") ||
    Buffer.byteLength(patch) > 64 * 1024 ||
    patch.includes("\n[truncated]\n") ||
    patch.includes("[REDACTED]")
  )
    throw unsupported();
  const sections = patch.split(/(?=^diff --git )/m);
  if (sections.length > 20) throw unsupported();
  const seen = new Set<string>();
  return sections.map((section) => {
    const [, metadata, next] = section.split("\n", 4);
    const kind =
      metadata === "new file mode 100644"
        ? "create"
        : /^deleted file mode 100(?:644|755)$/.test(metadata ?? "")
          ? "delete"
          : "update";
    const blob = (
      kind === "update"
        ? /^index ([a-f0-9]{40})\.\.([a-f0-9]{40}) 100(?:644|755)$/
        : /^index ([a-f0-9]{40})\.\.([a-f0-9]{40})$/
    ).exec((kind === "update" ? metadata : next) ?? "");
    const before = blob?.[1];
    const after = blob?.[2];
    const missing = "0".repeat(40);
    if (
      !before ||
      !after ||
      (before === missing) !== (kind === "create") ||
      (after === missing) !== (kind === "delete")
    )
      throw unsupported();
    const lines = section.trimEnd().split("\n");
    const emptyStructural =
      kind !== "update" &&
      lines.length === 3 &&
      (kind === "create" ? after : before) === blobHash("");
    const headerOffset = kind === "update" ? 2 : 3;
    if (
      !emptyStructural &&
      (!lines[headerOffset]?.startsWith("--- ") || !lines[headerOffset + 1]?.startsWith("+++ "))
    )
      throw unsupported();
    let files: ReturnType<typeof parsePatch>;
    try {
      files = parsePatch(section);
    } catch {
      throw unsupported();
    }
    const file = files[0];
    const path = (kind === "create" ? file?.newFileName : file?.oldFileName)?.slice(2) ?? "";
    const oldName = kind === "create" && !emptyStructural ? "/dev/null" : `a/${path}`;
    const newName = kind === "delete" && !emptyStructural ? "/dev/null" : `b/${path}`;
    if (
      !file ||
      files.length !== 1 ||
      file.oldFileName !== oldName ||
      file.newFileName !== newName ||
      (!emptyStructural && !file.hunks.length) ||
      !DraftPathSchema.safeParse(path).success ||
      seen.has(path) ||
      file.hunks.some((hunk) =>
        [hunk.oldStart, hunk.oldLines, hunk.newStart, hunk.newLines].some(
          (number) =>
            !Number.isSafeInteger(number) || number < 0 || number > MAX_DRAFT_FILE_BYTES + 1,
        ),
      )
    )
      throw unsupported();
    seen.add(path);
    return { file, path, before, after, kind, emptyStructural };
  });
}

export async function reviewDraftPatch(
  patch: string,
  started: DraftSnapshot,
  draft: DraftSnapshot,
  original: (path: string) => Promise<string | null>,
  canCreate?: (path: string) => Promise<boolean>,
  currentOriginal?: (path: string) => Promise<string | null>,
) {
  const files = parseTextPatch(patch);
  const snapshot = new Map(started.files.map(({ path, text }) => [path, text]));
  const saved = new Map(draft.files.map(({ path, text }) => [path, text]));
  return Promise.all(
    files.map(async ({ file, path, before, after, kind, emptyStructural }) => {
      const beforeBase = await original(path);
      const base = currentOriginal ? await currentOriginal(path) : beforeBase;
      const conflict = () =>
        new HttpError(
          409,
          "The patch does not match the saved draft. Download it to review the differences.",
        );
      const start = snapshot.has(path) ? (snapshot.get(path) ?? null) : beforeBase;
      if (
        kind === "create"
          ? start !== null
          : start === null || !DraftTextSchema.safeParse(start).success
      )
        throw new HttpError(
          422,
          "The patch contains a file that cannot be edited in a session draft.",
        );
      if (kind !== "create" && blobHash(start ?? "") !== before) throw conflict();
      const text = emptyStructural
        ? ""
        : applyPatch(start ?? "", file, { fuzzFactor: 0, autoConvertLineEndings: false });
      if (text === false || (kind === "delete" ? text !== "" : blobHash(text) !== after))
        throw conflict();
      if (
        kind !== "delete" &&
        base === null &&
        (kind === "create" || currentOriginal) &&
        !(await canCreate?.(path))
      )
        throw new HttpError(
          422,
          "The patch creates a file outside an existing folder or over a non-text entry.",
        );
      if (!DraftTextSchema.safeParse(text).success || containsDraftCredential(text))
        throw new HttpError(422, "The patched file exceeds draft limits or contains credentials.");
      const current = saved.has(path) ? (saved.get(path) ?? null) : base;
      const proposed = kind === "delete" ? null : text;
      const status = current === proposed ? "applied" : current === start ? "clean" : "conflict";
      return { path, base, start, current, proposed, status } as const;
    }),
  );
}

export function draftPatchEdit(path: string, chosen: string | null, base: string | null) {
  return {
    path,
    text: chosen === base ? null : chosen,
    ...(chosen === null && base !== null && { deleted: true as const }),
  };
}

export async function patchDraft(
  patch: string,
  draft: DraftSnapshot,
  original: (path: string) => Promise<string | null>,
  canCreate?: (path: string) => Promise<boolean>,
) {
  return (await reviewDraftPatch(patch, draft, draft, original, canCreate)).map(
    ({ path, proposed, base }) => draftPatchEdit(path, proposed, base),
  );
}
