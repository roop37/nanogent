"use client";

import type { DraftSnapshot } from "@nanogent/core";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { DraftConflictReview } from "./draft-conflict-review";
import { Button } from "./ui/button";

export function SessionSourceControl({ href, draft }: { href: string; draft: DraftSnapshot }) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState("");
  const router = useRouter();
  return (
    <section className="grid gap-3" aria-label="Source Control">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-medium">Draft changes</h2>
        <Button
          variant="outline"
          onClick={() => {
            setStatus("");
            setOpen(true);
          }}
        >
          Review pull
        </Button>
      </div>
      {draft.files.length ? (
        <ul className="divide-y divide-border rounded border">
          {draft.files.map(({ path, text }) => (
            <li key={path}>
              <Link
                className="flex justify-between gap-2 px-4 py-2 hover:bg-accent"
                prefetch={false}
                href={`${href}?${new URLSearchParams({ file: path })}`}
              >
                <span className="break-all font-mono text-sm">{path}</span>
                <span className="text-xs text-muted-foreground">
                  {text === null ? "Deleted" : "Changed"}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No saved changes.</p>
      )}
      {status && <output>{status}</output>}
      {open && (
        <DraftConflictReview
          pull
          endpoint={`/api${href}/pull`}
          close={() => setOpen(false)}
          onSaved={(version) => {
            setOpen(false);
            setStatus(`Pulled GitHub changes into draft version ${version}.`);
            router.refresh();
          }}
        />
      )}
    </section>
  );
}
