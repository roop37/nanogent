import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { patchDraft, reviewDraftPatch } from "../lib/server/draft-patch";

const hash = (text: string) =>
  createHash("sha1")
    .update(`blob ${Buffer.byteLength(text)}\0${text}`)
    .digest("hex");
const original = "first\nsecond\n";
const edited = "first\nupdated\n";
const patch = [
  "diff --git a/README.md b/README.md",
  `index ${hash(original)}..${hash(edited)} 100644`,
  "--- a/README.md",
  "+++ b/README.md",
  "@@ -2 +2 @@",
  "-second",
  "+updated",
  "",
].join("\n");
const absent = "0".repeat(40);
const addition = [
  "diff --git a/guide.md b/guide.md",
  "new file mode 100644",
  `index ${absent}..${hash(original)}`,
  "--- /dev/null",
  "+++ b/guide.md",
  "@@ -0,0 +1,2 @@",
  "+first",
  "+second",
  "",
].join("\n");
const deletion = [
  "diff --git a/README.md b/README.md",
  "deleted file mode 100644",
  `index ${hash(original)}..${absent}`,
  "--- a/README.md",
  "+++ /dev/null",
  "@@ -1,2 +0,0 @@",
  "-first",
  "-second",
  "",
].join("\n");

it("turns a run rename into one set of draft additions and deletions", async () => {
  const draft = { version: 0, files: [] };
  const read = async (path: string) => (path === "README.md" ? original : null);
  await expect(
    patchDraft(deletion.concat(addition), draft, read, async () => true),
  ).resolves.toEqual([
    { path: "README.md", text: null, deleted: true },
    { path: "guide.md", text: original },
  ]);
  await expect(patchDraft(addition, draft, read, async () => false)).rejects.toMatchObject({
    status: 422,
  });
});

it("applies a Git patch for an empty file with no hunks", async () => {
  const empty = [
    "diff --git a/empty.txt b/empty.txt",
    "new file mode 100644",
    `index ${absent}..${hash("")}`,
    "",
  ].join("\n");
  await expect(
    patchDraft(
      empty,
      { version: 0, files: [] },
      async () => null,
      async () => true,
    ),
  ).resolves.toEqual([{ path: "empty.txt", text: "" }]);
});

it("reconstructs the run result without replacing independent draft edits", async () => {
  const snapshot = { version: 1, files: [{ path: "README.md", text: original }] };
  const draft = { version: 2, files: [{ path: "README.md", text: "first\nlocal edit\n" }] };
  expect(await reviewDraftPatch(patch, snapshot, draft, async () => "pinned\n")).toMatchObject([
    {
      path: "README.md",
      start: original,
      current: draft.files[0]?.text,
      proposed: edited,
      status: "conflict",
    },
  ]);
});

it("checks the complete preimage even when the changed lines still match", async () => {
  const draft = { version: 1, files: [{ path: "README.md", text: "outside context\nsecond\n" }] };
  await expect(patchDraft(patch, draft, async () => original)).rejects.toMatchObject({
    status: 409,
  });
  await expect(
    patchDraft(
      patch.replace(hash(edited), "a".repeat(40)),
      { version: 0, files: [] },
      async () => original,
    ),
  ).rejects.toMatchObject({ status: 409 });
});

it.each([
  patch.replaceAll("README.md", ".git/config"),
  patch.replace("100644", "120000"),
  patch.replace("index ", "old mode 100755\nindex "),
  `${patch}\n[truncated]\n`,
  patch.replace(hash(original), hash(original).slice(0, 7)),
])("rejects unsupported patches before reading source", async (value) => {
  await expect(
    patchDraft(value, { version: 0, files: [] }, async () => {
      throw new Error("Unexpected source read");
    }),
  ).rejects.toMatchObject({ status: 422 });
});
