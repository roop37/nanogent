"use client";

import { useEffect, useState } from "react";
import type { CommitPreview, PreparedCommit } from "@/lib/workspace-commit";
import { Button } from "./ui/button";
import { Dialog } from "./ui/primitives";
import { Textarea } from "./ui/textarea";

export function PrepareCommitDialog({
  endpoint,
  close,
  onSaved,
}: {
  endpoint: string;
  close: () => void;
  onSaved: (commit: PreparedCommit) => void;
}) {
  const [preview, setPreview] = useState<CommitPreview>();
  const [paths, setPaths] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    fetch(endpoint, { signal: controller.signal })
      .then(async (response) => {
        const data = await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok) setError(data.error ?? "Could not load the commit preview.");
        else setPreview(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("Could not load the commit preview.");
      });
    return () => controller.abort();
  }, [endpoint]);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) close();
      }}
      title="Review commit"
      description="Select the draft files to include in the prepared work-branch commit."
      className="draft-conflict-dialog"
    >
      <form
        className="grid gap-4 p-4 sm:p-6"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!preview || !paths.length || !message.trim() || saving) return;
          setError("");
          setSaving(true);
          try {
            const response = await fetch(endpoint, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                base: preview.base,
                version: preview.version,
                paths,
                message,
              }),
            });
            const data = await response.json();
            if (!response.ok) setError(data.error ?? "Could not prepare the commit.");
            else onSaved(data.commit);
          } catch {
            setError("Could not confirm the preparation. Try saving the same selection again.");
          } finally {
            setSaving(false);
          }
        }}
      >
        <h2 className="pr-8 text-lg font-medium">Review commit</h2>
        {!preview && !error && <output>Loading draft changes…</output>}
        {preview && (
          <>
            <dl className="grid gap-1 text-sm">
              <div>
                <dt className="inline text-muted-foreground">Work branch </dt>
                <dd className="inline break-all font-mono">{preview.workBranch}</dd>
              </div>
              <div>
                <dt className="inline text-muted-foreground">Base </dt>
                <dd className="inline font-mono" title={preview.base}>
                  {preview.base.slice(0, 8)}
                </dd>
              </div>
            </dl>
            {preview.files.map(({ path, change, patch }, index) => (
              <fieldset key={path} className="min-w-0 space-y-2 rounded border border-border p-3">
                <legend className="sr-only">{path}</legend>
                <label
                  className="flex min-w-0 items-center gap-2 text-sm"
                  htmlFor={`commit-file-${index}`}
                >
                  <input
                    id={`commit-file-${index}`}
                    type="checkbox"
                    checked={paths.includes(path)}
                    disabled={saving}
                    onChange={(event) => {
                      const included = event.target.checked;
                      setPaths((prior) =>
                        included ? [...prior, path] : prior.filter((value) => value !== path),
                      );
                    }}
                  />
                  <span className="break-all font-mono">{path}</span>
                  <span className="text-xs text-muted-foreground">{change}</span>
                </label>
                <details>
                  <summary className="cursor-pointer text-sm">View diff</summary>
                  <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded bg-panel p-3 font-mono text-xs">
                    {patch}
                  </pre>
                </details>
              </fieldset>
            ))}
            {!preview.files.length && (
              <p className="text-sm text-muted-foreground">No saved changes to commit.</p>
            )}
            {preview.files.length > 0 && (
              <label className="grid gap-2 text-sm" htmlFor="commit-message">
                Commit message
                <Textarea
                  id="commit-message"
                  rows={3}
                  maxLength={2000}
                  disabled={saving}
                  value={message}
                  onChange={(event) => setMessage(event.target.value)}
                  required
                />
              </label>
            )}
          </>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={saving} onClick={close}>
            Close review
          </Button>
          {preview && preview.files.length > 0 && (
            <Button type="submit" disabled={saving || !paths.length || !message.trim()}>
              {saving ? "Preparing…" : "Prepare commit"}
            </Button>
          )}
        </div>
      </form>
    </Dialog>
  );
}
