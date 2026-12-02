"use client";

import { ArrowRight, GitFork } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { publicRepoUrl, repoUrlMessage } from "@/lib/repository-url";
import { useSettings } from "@/lib/settings";
import { type TaskTemplate, templates } from "@/lib/templates";
import { useRuns } from "./shell";
import { TemplateIcon } from "./template-icon";
import { Button } from "./ui/button";
import { useTaskSubmission } from "./use-task-submission";

export function FirstTask({ maxCost }: { maxCost: number }) {
  const [task, setTask] = useState("");
  const [template, setTemplate] = useState<TaskTemplate>();
  const prompt = useRef<HTMLTextAreaElement>(null);
  const { settings } = useSettings();
  const { models } = useRuns();
  const model = models.find(
    (option) =>
      option.provider === settings.defaultModel?.provider &&
      option.id === settings.defaultModel?.id,
  );
  const { submit, pending, error } = useTaskSubmission();

  return (
    <div className="first-task">
      <header>
        <h1>What should we work on?</h1>
      </header>
      <form
        className="first-task-form"
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const repoUrl = String(data.get("repoUrl")).trim();
          void submit({
            task,
            repoUrl,
            maxCostUsd: Math.min(maxCost, template?.maxCostUsd ?? settings.defaultCostUsd ?? 0.1),
            ...(model && { provider: model.provider, model: model.id }),
            ...(template?.verifyCommand && { verifyCommand: template.verifyCommand }),
            ...(template?.setupCommands && { setupCommands: template.setupCommands }),
          });
        }}
      >
        <label className="sr-only" htmlFor="first-task-description">
          Task description
        </label>
        <textarea
          id="first-task-description"
          ref={prompt}
          name="task"
          value={task}
          onChange={(event) => {
            event.currentTarget.setCustomValidity(
              event.currentTarget.value.trim() ? "" : "Describe the task.",
            );
            setTask(event.currentTarget.value);
          }}
          rows={4}
          required
          maxLength={12000}
          placeholder="Describe a change, a question, or something to fix"
        />
        <div className="first-task-actions">
          <label className="first-task-repo">
            <GitFork size={15} aria-hidden />
            <span aria-hidden>Repository</span>
            <input
              aria-label="Public repository URL"
              type="url"
              name="repoUrl"
              placeholder="https://github.com/owner/repository"
              maxLength={2048}
              required
              onChange={(event) => {
                const value = event.currentTarget.value.trim();
                event.currentTarget.setCustomValidity(
                  !value || publicRepoUrl.safeParse(value).success ? "" : repoUrlMessage,
                );
              }}
            />
          </label>
          <Button type="submit" disabled={pending}>
            {pending ? "Starting…" : "Start task"}
            <ArrowRight aria-hidden />
          </Button>
        </div>
        {error && (
          <p role="alert" className="first-task-error">
            {error}
          </p>
        )}
      </form>
      <section aria-labelledby="first-task-templates">
        <div className="first-task-template-heading">
          <h2 id="first-task-templates">Start with a template</h2>
          <Link href="/templates">
            Browse all <ArrowRight size={14} aria-hidden />
          </Link>
        </div>
        <div className="first-task-templates">
          {templates.slice(0, 6).map((item) => (
            <button
              type="button"
              key={item.id}
              aria-pressed={template?.id === item.id}
              onClick={() => {
                setTemplate(item);
                setTask(item.prompt);
                prompt.current?.setCustomValidity("");
                prompt.current?.focus();
              }}
            >
              <TemplateIcon id={item.id} />
              <span>{item.title}</span>
            </button>
          ))}
        </div>
      </section>
      <p className="first-task-description">
        Nanogent works in a clean copy of your repository and returns a written result or a patch to
        review.
      </p>
    </div>
  );
}
