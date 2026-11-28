"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { PreparedCommit } from "@/lib/workspace-commit";
import { DraftConflictReview } from "./draft-conflict-review";
import { PrepareCommitDialog } from "./prepare-commit";
import { Button } from "./ui/button";

export function SessionSourceControl({
  href,
  files,
  commits,
}: {
  href: string;
  files: { path: string; deleted: boolean }[];
  commits: PreparedCommit[];
}) {
  const [open, setOpen] = useState<"pull" | "commit">();
  const [status, setStatus] = useState("");
  const router = useRouter();
  return (
    <section className="grid gap-3" aria-label="Source Control">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-medium">Draft changes</h2>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            onClick={() => {
              setStatus("");
              setOpen("pull");
            }}
          >
            Review pull
          </Button>
          <Button
            disabled={!files.length}
            onClick={() => {
              setStatus("");
              setOpen("commit");
            }}
          >
            Review commit
          </Button>
        </div>
      </div>
      {files.length ? (
        <ul className="divide-y divide-border rounded border">
          {files.map(({ path, deleted }) => (
            <li key={path}>
              <Link
                className="flex justify-between gap-2 px-4 py-2 hover:bg-accent"
                prefetch={false}
                href={`${href}?${new URLSearchParams({ file: path })}`}
              >
                <span className="break-all font-mono text-sm">{path}</span>
                <span className="text-xs text-muted-foreground">
                  {deleted ? "Deleted" : "Changed"}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No saved changes.</p>
      )}
      {status && <output>{status}</output>}
      {commits.length > 0 && (
        <section className="grid gap-2" aria-label="Prepared commits">
          <h2 className="font-medium">Prepared commits</h2>
          <ul className="divide-y divide-border rounded border">
            {commits.map((commit) => (
              <li key={commit.id} className="grid gap-1 px-4 py-2">
                <p className="whitespace-pre-wrap break-words text-sm">{commit.message}</p>
                <p className="break-all font-mono text-xs text-muted-foreground">
                  {commit.workBranch}
                </p>
                <p className="text-xs text-muted-foreground">
                  {commit.baseBranch} · {commit.baseCommit.slice(0, 8)} · Draft{" "}
                  {commit.draftVersion} · {commit.fileCount}{" "}
                  {commit.fileCount === 1 ? "file" : "files"}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
      {open === "pull" && (
        <DraftConflictReview
          pull
          endpoint={`/api${href}/pull`}
          close={() => setOpen(undefined)}
          onSaved={(version) => {
            setOpen(undefined);
            setStatus(`Pulled GitHub changes into draft version ${version}.`);
            router.refresh();
          }}
        />
      )}
      {open === "commit" && (
        <PrepareCommitDialog
          endpoint={`/api${href}/commits`}
          close={() => setOpen(undefined)}
          onSaved={() => {
            setOpen(undefined);
            setStatus("Commit prepared.");
            router.refresh();
          }}
        />
      )}
    </section>
  );
}
