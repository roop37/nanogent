"use client";

import { useEffect, useState } from "react";
import { Button } from "./ui/button";
import { Dialog, Select } from "./ui/primitives";
import { Textarea } from "./ui/textarea";

type Choice = "keep" | "run" | "edit";
type ReviewFile = {
  path: string;
  start: string | null;
  current: string | null;
  proposed: string | null;
  status: "clean" | "conflict" | "applied";
};
type Review = { version: number; files: ReviewFile[]; from?: string; to?: string };

function FileText({ text }: { text: string | null }) {
  return (
    <pre className="mt-1 max-h-52 overflow-auto whitespace-pre-wrap break-words rounded border border-border p-2 font-mono text-xs">
      {text ?? "File absent"}
    </pre>
  );
}

export function DraftConflictReview({
  endpoint,
  close,
  onSaved,
  pull = false,
}: {
  endpoint: string;
  close: () => void;
  onSaved: (version: number, changed: boolean) => void;
  pull?: boolean;
}) {
  const [review, setReview] = useState<Review>();
  const [choices, setChoices] = useState(new Map<string, Choice>());
  const [merged, setMerged] = useState(new Map<string, string>());
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [reload, setReload] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Reload versions starts a new review fetch.
  useEffect(() => {
    const controller = new AbortController();
    fetch(endpoint, { signal: controller.signal })
      .then(async (response) => {
        const data = await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok) setError(data.error ?? "Could not load the review.");
        else setReview(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("Could not load the review.");
      });
    return () => controller.abort();
  }, [endpoint, reload]);

  const pending = review?.files.filter(({ status }) => status !== "applied") ?? [];
  const title = pull ? "Review GitHub pull" : "Review draft conflict";
  const incoming = pull ? "GitHub version" : "Run result";
  const hasChanges = pull ? !!review?.to && review.from !== review.to : pending.length > 0;
  const choiceFor = (file: ReviewFile) =>
    choices.get(file.path) ?? (file.status === "clean" ? "run" : undefined);
  const mergedText = (file: ReviewFile) =>
    merged.get(file.path) ?? file.current ?? file.proposed ?? "";

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) close();
      }}
      title={title}
      description={`Compare the current draft with the ${incoming.toLowerCase()} before saving.`}
      className="draft-conflict-dialog"
    >
      <form
        className="grid gap-4 p-4 sm:p-6"
        onSubmit={async (event) => {
          event.preventDefault();
          if (saving || !review || !hasChanges || pending.some((file) => !choiceFor(file))) return;
          setError("");
          setSaving(true);
          try {
            const response = await fetch(endpoint, {
              method: pull ? "POST" : "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                version: review.version,
                ...(pull && { from: review.from, to: review.to }),
                files: pending.map((file) => {
                  const choice = choiceFor(file);
                  return {
                    path: file.path,
                    choice,
                    ...(choice === "edit" && { text: mergedText(file) }),
                  };
                }),
              }),
            });
            const data = await response.json();
            if (!response.ok) setError(data.error ?? "Could not save the resolution.");
            else onSaved(data.version, data.changed);
          } catch {
            setError("Could not confirm the update. Check the session draft before saving again.");
          } finally {
            setSaving(false);
          }
        }}
      >
        <h2 className="pr-8 text-lg font-medium">{title}</h2>
        {review && (
          <p className="text-sm text-muted-foreground">Current draft version {review.version}</p>
        )}
        {pull && review && (
          <p className="text-sm">
            {hasChanges
              ? `${review.from?.slice(0, 8)} → ${review.to?.slice(0, 8)}`
              : "This session is up to date."}
          </p>
        )}
        {!review && !error && <output>Loading file versions…</output>}
        {review?.files.map((file, index) => (
          <fieldset key={file.path} className="min-w-0 space-y-3 rounded border border-border p-3">
            <legend className="break-all px-1 font-mono text-sm">{file.path}</legend>
            {file.status === "applied" ? (
              <p className="text-sm text-muted-foreground">Already in the draft</p>
            ) : (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                  <section className="min-w-0">
                    <h3 className="text-sm font-medium">Current draft</h3>
                    <FileText text={file.current} />
                  </section>
                  <section className="min-w-0">
                    <h3 className="text-sm font-medium">{incoming}</h3>
                    <FileText text={file.proposed} />
                  </section>
                </div>
                <details className="text-sm">
                  <summary className="cursor-pointer">
                    {pull ? "Previous GitHub version" : "File when the run started"}
                  </summary>
                  <FileText text={file.start} />
                </details>
                <label className="grid gap-1 text-sm" htmlFor={`draft-resolution-${index}`}>
                  Resolution
                  <Select
                    id={`draft-resolution-${index}`}
                    value={choiceFor(file) ?? ""}
                    disabled={saving}
                    onChange={(event) => {
                      const choice = event.target.value as Choice;
                      setChoices((prior) => new Map(prior).set(file.path, choice));
                    }}
                  >
                    <option value="" disabled>
                      Choose an action
                    </option>
                    <option value="keep">Keep current draft</option>
                    <option value="run">{pull ? "Use GitHub version" : "Use run result"}</option>
                    <option value="edit">Edit merged text</option>
                  </Select>
                </label>
                {choiceFor(file) === "edit" && (
                  <label className="grid gap-1 text-sm" htmlFor={`draft-merged-${index}`}>
                    Merged text
                    <Textarea
                      id={`draft-merged-${index}`}
                      value={mergedText(file)}
                      className="font-mono"
                      rows={8}
                      disabled={saving}
                      onChange={(event) => {
                        const text = event.target.value;
                        setMerged((prior) => new Map(prior).set(file.path, text));
                      }}
                    />
                  </label>
                )}
              </>
            )}
          </fieldset>
        ))}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={saving} onClick={close}>
            Close review
          </Button>
          {error && (
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => {
                setError("");
                setReview(undefined);
                setChoices(new Map());
                setMerged(new Map());
                setReload((value) => value + 1);
              }}
            >
              Reload versions
            </Button>
          )}
          {hasChanges && (
            <Button type="submit" disabled={saving || pending.some((file) => !choiceFor(file))}>
              {saving ? "Saving…" : pull ? "Pull changes" : "Save resolution"}
            </Button>
          )}
        </div>
      </form>
    </Dialog>
  );
}
