import { expect, it } from "vitest";
import { planSessionPull } from "../lib/server/session-pull";

it("preserves local-only edits and detects edits to the same upstream file", async () => {
  const files = [
    { path: "local.txt", text: "mine" },
    { path: "shared.txt", text: "mine" },
    { path: "deleted.txt", text: null },
    { path: "identical.txt", text: "agreed" },
  ];
  const results = await planSessionPull(files, "old", "new", async (ref, path) => {
    if (path === "deleted.txt" && ref === "new") return null;
    return {
      entries: null,
      text:
        ref === "old" || path === "local.txt"
          ? "base"
          : path === "identical.txt"
            ? "agreed"
            : "incoming",
    };
  });
  expect(results).toMatchObject([
    { path: "local.txt", conflict: false, proposed: "base" },
    { path: "shared.txt", conflict: true, proposed: "incoming" },
    { path: "deleted.txt", conflict: false, proposed: null },
    { path: "identical.txt", conflict: false, proposed: "agreed" },
  ]);
});

it("rejects a pull when an upstream folder containing local edits was removed", async () => {
  const files = [{ path: "old/local.txt", text: "draft" }];
  await expect(planSessionPull(files, "old", "new", async () => null)).rejects.toMatchObject({
    status: 422,
  });
});
