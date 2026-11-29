"use client";

import { useEffect, useState } from "react";
import type { PullRequestPreview } from "@/lib/server/session-pull-request";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Dialog } from "./ui/primitives";
import { Textarea } from "./ui/textarea";

export function PullRequestDialog({
  endpoint,
  close,
  onSaved,
}: {
  endpoint: string;
  close: () => void;
  onSaved: (number: number, reused: boolean) => void;
}) {
  const [preview, setPreview] = useState<PullRequestPreview>();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [draft, setDraft] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetch(endpoint, { signal: controller.signal })
      .then(async (response) => {
        const data = await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok) setError(data.error ?? "Could not load the pull request review.");
        else {
          setTitle(data.defaultTitle);
          setPreview(data);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("Could not load the pull request review.");
      });
    return () => controller.abort();
  }, [endpoint]);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) close();
      }}
      title="Review pull request"
      description="Open a GitHub pull request from the published work branch."
    >
      <form
        className="grid gap-4 p-5"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!preview || !title.trim() || saving) return;
          setSaving(true);
          setError("");
          try {
            const response = await fetch(endpoint, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                headSha: preview.headSha,
                baseSha: preview.baseSha,
                title,
                body,
                draft,
              }),
            });
            const data = await response.json();
            if (!response.ok) setError(data.error ?? "Could not create the pull request.");
            else onSaved(data.number, data.reused);
          } catch {
            setError("Could not confirm creation. Retry to find the pull request on GitHub.");
          } finally {
            setSaving(false);
          }
        }}
      >
        <h2 className="pr-8 text-lg font-medium">Review pull request</h2>
        {!preview && !error && <output>Checking GitHub branches…</output>}
        {preview && (
          <>
            <dl className="grid gap-1 text-sm">
              <div>
                <dt className="inline text-muted-foreground">From </dt>
                <dd className="inline break-all font-mono">
                  {preview.head} · {preview.headSha.slice(0, 8)}
                </dd>
              </div>
              <div>
                <dt className="inline text-muted-foreground">Into </dt>
                <dd className="inline break-all font-mono">
                  {preview.base} · {preview.baseSha.slice(0, 8)}
                </dd>
              </div>
            </dl>
            <label className="grid gap-2 text-sm" htmlFor="pull-request-title">
              Title
              <Input
                id="pull-request-title"
                required
                maxLength={256}
                disabled={saving}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
            </label>
            <label className="grid gap-2 text-sm" htmlFor="pull-request-body">
              Description (optional)
              <Textarea
                id="pull-request-body"
                rows={4}
                maxLength={8000}
                disabled={saving}
                value={body}
                onChange={(event) => setBody(event.target.value)}
              />
            </label>
            <label className="flex items-center gap-2 text-sm" htmlFor="draft-pull-request">
              <input
                id="draft-pull-request"
                type="checkbox"
                checked={draft}
                disabled={saving}
                onChange={(event) => setDraft(event.target.checked)}
              />
              Create as draft
            </label>
          </>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={saving} onClick={close}>
            Cancel
          </Button>
          {preview && (
            <Button type="submit" disabled={saving || !title.trim()}>
              {saving ? "Creating…" : "Create pull request"}
            </Button>
          )}
        </div>
      </form>
    </Dialog>
  );
}
