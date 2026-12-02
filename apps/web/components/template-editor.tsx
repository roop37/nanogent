"use client";

import { useState } from "react";
import { type TaskTemplate, templateSchema } from "@/lib/templates";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Dialog } from "./ui/primitives";
import { Textarea } from "./ui/textarea";

type Draft = Partial<Omit<TaskTemplate, "tags">>;

export function TemplateEditor({
  initial,
  onClose,
  onSave,
  onRemove,
}: {
  initial: Draft;
  onClose: () => void;
  onSave: (item: TaskTemplate) => boolean;
  onRemove?: (id: string) => boolean;
}) {
  const [error, setError] = useState("");
  const [remove, setRemove] = useState(false);
  const editing = Boolean(initial.id);
  const title = editing ? "Edit template" : "Save a template";

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={title}
      description="Save a reusable prompt and task options in this browser."
      className="template-editor"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const commands = String(data.get("setup"))
            .trim()
            .split("\n")
            .map((line) => line.trim())
            .filter(Boolean);
          const result = templateSchema.safeParse({
            id: initial.id ?? `saved-${crypto.randomUUID()}`,
            title: String(data.get("title")).trim(),
            description: String(data.get("description")).trim(),
            prompt: String(data.get("prompt")).trim(),
            verifyCommand: String(data.get("verify")).trim() || undefined,
            setupCommands: commands.length ? commands : undefined,
            maxCostUsd: Number(data.get("cost")),
            tags: ["Saved"],
          });
          if (!result.success) {
            setError(
              "Fill in the required fields and enter up to 10 setup commands of 2,000 characters each.",
            );
          } else if (!onSave(result.data)) {
            setError(
              "Could not save the template. You can keep up to 30 templates in this browser.",
            );
          }
        }}
      >
        <header>
          <h2>{title}</h2>
          <p>Saved for your account in this browser.</p>
        </header>
        <label htmlFor="template-name">
          Name
          <Input
            id="template-name"
            name="title"
            required
            maxLength={80}
            defaultValue={initial.title}
            placeholder="Fix a flaky test"
          />
        </label>
        <label htmlFor="template-description">
          Description
          <Input
            id="template-description"
            name="description"
            required
            maxLength={160}
            defaultValue={initial.description}
            placeholder="Investigate an intermittent failure"
          />
        </label>
        <label htmlFor="template-prompt">
          Prompt
          <Textarea
            id="template-prompt"
            name="prompt"
            required
            rows={4}
            maxLength={12000}
            defaultValue={initial.prompt}
          />
        </label>
        <div className="template-editor-grid">
          <label htmlFor="template-verify">
            Verify command
            <Input
              id="template-verify"
              name="verify"
              maxLength={2000}
              defaultValue={initial.verifyCommand}
              placeholder="npm test"
            />
          </label>
          <label htmlFor="template-cost">
            Cost cap (USD)
            <Input
              id="template-cost"
              name="cost"
              type="number"
              min={0.0001}
              step="any"
              required
              defaultValue={initial.maxCostUsd ?? 0.1}
            />
          </label>
        </div>
        <label htmlFor="template-setup">
          Setup commands
          <Textarea
            id="template-setup"
            name="setup"
            rows={2}
            maxLength={20010}
            defaultValue={initial.setupCommands?.join("\n")}
            placeholder="One command per line"
          />
        </label>
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        <footer>
          {onRemove && initial.id && (
            <Button
              type="button"
              variant={remove ? "danger" : "ghost"}
              onClick={() => {
                if (!remove) setRemove(true);
                else if (initial.id && !onRemove(initial.id))
                  setError("Could not delete the template.");
              }}
            >
              {remove ? "Confirm delete" : "Delete template"}
            </Button>
          )}
          <Button type="submit">Save template</Button>
        </footer>
      </form>
    </Dialog>
  );
}
