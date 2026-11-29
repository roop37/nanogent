"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { PreparedCommit } from "@/lib/workspace-commit";
import { DraftConflictReview } from "./draft-conflict-review";
import { PrepareCommitDialog } from "./prepare-commit";
import { PullRequestDialog } from "./pull-request-dialog";
import { Button } from "./ui/button";
import { Dialog } from "./ui/primitives";

export function SessionSourceControl({
  href,
  files,
  commits,
  repository,
  publishedSha,
  pullRequestNumber,
}: {
  href: string;
  files: { path: string; deleted: boolean }[];
  commits: PreparedCommit[];
  repository: string;
  publishedSha: string | null;
  pullRequestNumber: number | null;
}) {
  const [open, setOpen] = useState<"pull" | "commit" | "pull-request" | "work-branch">();
  const [push, setPush] = useState<PreparedCommit>();
  const [pushing, setPushing] = useState(false);
  const [pushError, setPushError] = useState("");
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
      {publishedSha && (
        <section className="grid gap-2" aria-label="Published work branch">
          <div className="flex flex-wrap items-center gap-3">
            <a
              className="text-sm text-link"
              href={`https://github.com/${repository}/commit/${publishedSha}`}
            >
              Published head · {publishedSha.slice(0, 8)}
            </a>
            <Button
              variant="outline"
              onClick={() => {
                setStatus("");
                setOpen("work-branch");
              }}
            >
              Review work branch update
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                setStatus("");
                setOpen("pull-request");
              }}
            >
              Review pull request
            </Button>
            {pullRequestNumber !== null && (
              <a
                className="text-sm text-link"
                href={`https://github.com/${repository}/pull/${pullRequestNumber}`}
              >
                View pull request #{pullRequestNumber}
              </a>
            )}
          </div>
        </section>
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
                {commit.pushedSha ? (
                  <a
                    className="w-fit text-sm text-link"
                    href={`https://github.com/${repository}/commit/${commit.pushedSha}`}
                  >
                    View on GitHub · {commit.pushedSha.slice(0, 8)}
                  </a>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    className="w-fit"
                    onClick={() => {
                      setStatus("");
                      setPushError("");
                      setPush(commit);
                    }}
                  >
                    Push
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {open === "pull" && (
        <DraftConflictReview
          mode="pull"
          endpoint={`/api${href}/pull`}
          close={() => setOpen(undefined)}
          onSaved={(version) => {
            setOpen(undefined);
            setStatus(`Pulled GitHub changes into draft version ${version}.`);
            router.refresh();
          }}
        />
      )}
      {open === "work-branch" && (
        <DraftConflictReview
          mode="work-branch"
          endpoint={`/api${href}/work-branch`}
          close={() => setOpen(undefined)}
          onSaved={(sha) => {
            setOpen(undefined);
            setStatus(`Updated the GitHub work branch to ${sha.slice(0, 8)}.`);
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
      {open === "pull-request" && (
        <PullRequestDialog
          endpoint={`/api${href}/pull-request`}
          close={() => setOpen(undefined)}
          onSaved={(number, reused) => {
            setOpen(undefined);
            setStatus(
              reused
                ? `Linked existing pull request #${number}.`
                : `Created pull request #${number}.`,
            );
            router.refresh();
          }}
        />
      )}
      {push && (
        <Dialog
          open
          onOpenChange={(next) => {
            if (!next && !pushing) setPush(undefined);
          }}
          title="Push prepared commit"
          description="Publish the prepared files to the GitHub work branch."
        >
          <div className="grid gap-3 p-5">
            <h2 className="pr-8 text-lg font-medium">Push prepared commit</h2>
            <p className="whitespace-pre-wrap break-words text-sm">{push.message}</p>
            <p className="break-all text-sm text-muted-foreground">
              Publish {push.fileCount} {push.fileCount === 1 ? "file" : "files"} to {repository} on{" "}
              {push.workBranch}.
            </p>
            {pushError && (
              <p role="alert" className="text-sm text-destructive">
                {pushError}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" disabled={pushing} onClick={() => setPush(undefined)}>
                Cancel
              </Button>
              <Button
                disabled={pushing}
                onClick={async () => {
                  if (pushing) return;
                  setPushing(true);
                  setPushError("");
                  try {
                    const response = await fetch(`/api${href}/commits/${push.id}/push`, {
                      method: "POST",
                    });
                    const data = await response.json();
                    if (!response.ok) {
                      setPushError(data.error ?? "Could not push the commit.");
                      return;
                    }
                    setPush(undefined);
                    setStatus(`Pushed ${String(data.sha).slice(0, 8)} to GitHub.`);
                    router.refresh();
                  } catch {
                    setPushError("Could not confirm the push. Retry to check the work branch.");
                  } finally {
                    setPushing(false);
                  }
                }}
              >
                {pushing ? "Pushing…" : "Push to GitHub"}
              </Button>
            </div>
          </div>
        </Dialog>
      )}
    </section>
  );
}
