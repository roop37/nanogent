import { DraftPathSchema, DraftVersionSchema } from "@nanogent/core";
import { z } from "zod";
import { commitSha } from "./projects";

export function sessionWorkBranch(sessionId: string) {
  return `nanogent/${sessionId}`;
}

export function mergeRecordId(sessionId: string, sha: string) {
  return `merge:${sessionId}:${sha}`;
}

export const prepareCommitSchema = z.strictObject({
  version: DraftVersionSchema,
  base: commitSha,
  message: z
    .string()
    .trim()
    .min(1)
    .max(2000)
    .refine((text) => !/[\p{Cc}\p{Cs}]/u.test(text.replace(/[\n\t]/g, ""))),
  paths: z
    .array(DraftPathSchema)
    .min(1)
    .max(20)
    .refine((paths) => new Set(paths).size === paths.length),
});
export type PrepareCommit = z.infer<typeof prepareCommitSchema>;

export type PreparedCommit = {
  id: string;
  baseBranch: string;
  baseCommit: string;
  workBranch: string;
  draftVersion: number;
  message: string;
  fileCount: number;
  pushedSha?: string;
};

export type CommitPreview = {
  version: number;
  base: string;
  workBranch: string;
  files: { path: string; change: "Added" | "Modified" | "Deleted"; patch: string }[];
};
