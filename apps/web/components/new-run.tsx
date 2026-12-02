"use client";

import type { ModelProvider } from "@nanogent/core";
import { Command } from "cmdk";
import {
  ArrowLeft,
  ArrowRight,
  BookmarkPlus,
  Check,
  ChevronDown,
  Cpu,
  GitBranch,
  GitFork,
  LayoutTemplate,
  Link2,
  SlidersHorizontal,
} from "lucide-react";
import Link from "next/link";
import { type ReactNode, useRef, useState } from "react";
import type { ProjectSession } from "@/lib/projects";
import { publicRepoUrl, repoUrlMessage } from "@/lib/repository-url";
import { useSavedTemplates } from "@/lib/saved-templates";
import { useSettings } from "@/lib/settings";
import { type TaskTemplate, templates } from "@/lib/templates";
import { modelName, providerName } from "@/lib/types";
import { useRuns } from "./shell";
import { TemplateEditor } from "./template-editor";
import { TemplateIcon } from "./template-icon";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Kbd, Popover, Skeleton } from "./ui/primitives";
import { Textarea } from "./ui/textarea";
import { useTaskSubmission } from "./use-task-submission";

type Model = {
  provider: ModelProvider;
  id: string;
  input: number;
  output: number;
  label?: string;
};

type Props = {
  userId: string;
  models: Model[];
  defaultModel: string;
  defaultProvider: ModelProvider;
  maxCost: number;
  dailyCap: number;
  initialProjectId: string;
  projects: { id: string; fullName: string; branch: string }[];
  session?: ProjectSession;
  templateId?: string;
};

function Picker({
  name,
  icon,
  text,
  className,
  children,
}: {
  name: string;
  icon: ReactNode;
  text: string;
  className?: string;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Popover
      label={name}
      open={open}
      onOpenChange={setOpen}
      side="bottom"
      trigger={
        <button
          type="button"
          className={`composer-chip ${className ?? ""}`}
          aria-label={`${name}: ${text}`}
        >
          {icon}
          <span>{text}</span>
          <ChevronDown aria-hidden size={13} />
        </button>
      }
    >
      <Command className="composer-picker" label={name}>
        <Command.Input aria-label={`Search ${name.toLowerCase()}`} placeholder="Search…" />
        <Command.List>
          <Command.Empty>No matches.</Command.Empty>
          {children(() => setOpen(false))}
        </Command.List>
      </Command>
    </Popover>
  );
}

function PickerOption({
  value,
  selected,
  onSelect,
  icon,
  title,
  description,
}: {
  value: string;
  selected: boolean;
  onSelect: () => void;
  icon: ReactNode;
  title: string;
  description?: string;
}) {
  return (
    <Command.Item value={value} onSelect={onSelect}>
      {icon}
      <span className="composer-option-copy">
        <span>{title}</span>
        {description && <small>{description}</small>}
      </span>
      {selected && <Check aria-label="Current selection" size={15} />}
    </Command.Item>
  );
}

const modelTitle = (model: Pick<Model, "label" | "id">) => model.label ?? modelName(model.id);
const costText = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 4,
}).format;
const commands = (value: string) =>
  value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

function RunForm({
  models,
  defaultModel,
  defaultProvider,
  maxCost,
  dailyCap,
  initialProjectId,
  projects,
  session,
  template,
  library,
}: Omit<Props, "templateId" | "userId"> & {
  template: TaskTemplate | undefined;
  library: ReturnType<typeof useSavedTemplates>;
}) {
  const { allowance } = useRuns();
  const { settings } = useSettings();
  const [task, setTask] = useState(template?.prompt ?? "");
  const [selectedTemplate, setSelectedTemplate] = useState(template);
  const [costOverride, setCost] = useState<number>();
  const [modelOverride, setModel] = useState<Model>();
  const [projectId, setProjectId] = useState(initialProjectId);
  const [repoUrl, setRepoUrl] = useState("");
  const [repoError, setRepoError] = useState("");
  const [verify, setVerify] = useState(template?.verifyCommand ?? "");
  const [setup, setSetup] = useState(template?.setupCommands?.join("\n") ?? "");
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveMessage, setSaveMessage] = useState("");
  const { submit, pending, error, setError } = useTaskSubmission();
  const prompt = useRef<HTMLTextAreaElement>(null);
  const project = projects.find(({ id }) => id === projectId);
  const preferred = models.find(
    ({ provider, id }) =>
      provider === settings.defaultModel?.provider && id === settings.defaultModel.id,
  );
  const fallback = models.find(
    ({ provider, id }) => provider === defaultProvider && id === defaultModel,
  );
  const model = modelOverride ?? preferred ?? fallback;
  const provider = model?.provider ?? defaultProvider;
  const cost = Math.min(
    maxCost,
    costOverride ?? selectedTemplate?.maxCostUsd ?? settings.defaultCostUsd ?? 0.1,
  );
  const sessionHref = session ? `/projects/${session.projectId}/sessions/${session.id}` : "/";
  const remaining = allowance ? Math.max(0, dailyCap - allowance.charged) : undefined;

  function applyTemplate(item: TaskTemplate) {
    setSelectedTemplate(item);
    setTask(item.prompt);
    setCost(undefined);
    setVerify(item.verifyCommand ?? "");
    setSetup(item.setupCommands?.join("\n") ?? "");
    setError("");
    prompt.current?.setCustomValidity("");
  }

  return (
    <div className="new-run-page task-composer-page">
      <form
        className="flex min-h-0 flex-1 flex-col"
        onKeyDown={(event) => {
          if (
            (event.metaKey || event.ctrlKey) &&
            event.key === "Enter" &&
            !event.defaultPrevented &&
            event.currentTarget.contains(event.target as Node)
          ) {
            event.preventDefault();
            if (!pending) event.currentTarget.requestSubmit();
          }
        }}
        onSubmit={(event) => {
          event.preventDefault();
          if (!projectId && !publicRepoUrl.safeParse(repoUrl.trim()).success) {
            const input = event.currentTarget.elements.namedItem("repoUrl");
            if (input instanceof HTMLInputElement) {
              input.setCustomValidity(repoUrlMessage);
              input.reportValidity();
            }
            setRepoError(repoUrlMessage);
            return;
          }
          void submit({
            ...(projectId
              ? { projectId, ...(session && { sessionId: session.id }) }
              : { repoUrl: repoUrl.trim() }),
            task: task.trim(),
            model: model?.id ?? defaultModel,
            provider,
            maxCostUsd: cost,
            setupCommands: commands(setup),
            ...(verify.trim() && { verifyCommand: verify.trim() }),
          });
        }}
      >
        <div className="new-run-scroll composer-scroll">
          <div className="composer-width">
            <header className="composer-header">
              {session && (
                <Link href={sessionHref} className="composer-back">
                  <ArrowLeft size={14} aria-hidden /> Back to session
                </Link>
              )}
              <h1 className="page-title">New task</h1>
              <p>Describe what you want to change, test, or understand.</p>
            </header>
            <div className="composer-surface">
              <div className="composer-prompt-label">
                <label htmlFor="task">Task</label>
                {selectedTemplate && (
                  <span>
                    <LayoutTemplate size={13} aria-hidden /> {selectedTemplate.title}
                  </span>
                )}
              </div>
              <textarea
                className="composer-prompt"
                id="task"
                name="task"
                ref={prompt}
                required
                maxLength={12000}
                rows={5}
                value={task}
                onChange={(event) => {
                  const value = event.target.value;
                  event.currentTarget.setCustomValidity(value.trim() ? "" : "Describe the task.");
                  setTask(value);
                }}
                placeholder="What should Nanogent work on?"
              />
              <div className="composer-controls">
                {session ? (
                  <span
                    className="composer-chip composer-static"
                    title={`${session.branch} · ${session.commitSha.slice(0, 8)}`}
                  >
                    <GitBranch size={15} aria-hidden /> <span>{session.name}</span>
                  </span>
                ) : (
                  projects.length > 0 && (
                    <Picker
                      name="Repository source"
                      icon={<GitFork size={15} aria-hidden />}
                      text={project?.fullName ?? "Public URL"}
                    >
                      {(close) => (
                        <>
                          <Command.Group heading="Imported projects">
                            {projects.map((item) => (
                              <PickerOption
                                key={item.id}
                                value={`${item.fullName} ${item.branch} ${item.id}`}
                                icon={<GitFork size={15} aria-hidden />}
                                title={item.fullName}
                                description={item.branch}
                                selected={projectId === item.id}
                                onSelect={() => {
                                  setProjectId(item.id);
                                  setError("");
                                  close();
                                }}
                              />
                            ))}
                          </Command.Group>
                          <Command.Group heading="Direct link">
                            <PickerOption
                              value="public repository URL"
                              icon={<Link2 size={15} aria-hidden />}
                              title="Paste a public repository URL"
                              selected={!projectId}
                              onSelect={() => {
                                setProjectId("");
                                setError("");
                                close();
                              }}
                            />
                          </Command.Group>
                        </>
                      )}
                    </Picker>
                  )
                )}
                {!projectId && (
                  <label className="composer-repo">
                    <GitFork size={15} aria-hidden />
                    <span className="sr-only">Public repository URL</span>
                    <input
                      id="repoUrl"
                      name="repoUrl"
                      type="url"
                      required
                      maxLength={2048}
                      value={repoUrl}
                      aria-invalid={!!repoError}
                      aria-describedby="composer-repository-help"
                      placeholder="https://github.com/owner/repository"
                      onChange={(event) => {
                        const value = event.target.value;
                        const message =
                          !value || publicRepoUrl.safeParse(value.trim()).success
                            ? ""
                            : repoUrlMessage;
                        event.target.setCustomValidity(message);
                        setRepoUrl(value);
                        setRepoError(message);
                      }}
                    />
                  </label>
                )}
                <Picker
                  name="Model"
                  icon={<Cpu size={15} aria-hidden />}
                  text={model ? modelTitle(model) : modelName(defaultModel)}
                  className="composer-model"
                >
                  {(close) =>
                    [...new Set(models.map((item) => item.provider))].map((id) => (
                      <Command.Group key={id} heading={providerName[id]}>
                        {models
                          .filter((item) => item.provider === id)
                          .map((item) => (
                            <PickerOption
                              key={item.id}
                              value={`${modelTitle(item)} ${providerName[id]} ${item.id}`}
                              selected={provider === id && model?.id === item.id}
                              onSelect={() => {
                                setModel(item);
                                close();
                              }}
                              icon={<Cpu size={15} aria-hidden />}
                              title={modelTitle(item)}
                              description={`$${item.input} input / $${item.output} output per 1M tokens`}
                            />
                          ))}
                      </Command.Group>
                    ))
                  }
                </Picker>
              </div>
            </div>
            {!projectId && (
              <p
                id="composer-repository-help"
                className={`composer-help ${repoError ? "text-destructive" : ""}`}
              >
                {repoError || "Public repositories on GitHub, GitLab, and Bitbucket."}
              </p>
            )}
            {project && (
              <p className="composer-help">
                <GitBranch size={14} aria-hidden />
                {session
                  ? `${project.fullName} · ${session.branch} · ${session.commitSha.slice(0, 8)}`
                  : `${project.branch} · Pinned commit`}
              </p>
            )}
            <section className="composer-templates" aria-labelledby="composer-template-heading">
              <div className="composer-section-heading">
                <h2 id="composer-template-heading">Start with a template</h2>
                <Picker
                  name="Choose a template"
                  icon={<LayoutTemplate size={15} aria-hidden />}
                  text="Browse all"
                >
                  {(close) => {
                    const group = (label: string, items: TaskTemplate[]) => (
                      <Command.Group heading={label}>
                        {items.map((item) => (
                          <PickerOption
                            key={item.id}
                            value={`${item.title} ${item.id}`}
                            title={item.title}
                            description={item.description}
                            selected={selectedTemplate?.id === item.id}
                            icon={<TemplateIcon id={item.id} />}
                            onSelect={() => {
                              applyTemplate(item);
                              close();
                            }}
                          />
                        ))}
                      </Command.Group>
                    );

                    return (
                      <>
                        {library.saved.length > 0 && group("Saved", library.saved)}
                        {group("Built in", templates)}
                      </>
                    );
                  }}
                </Picker>
              </div>
              <div className="composer-templates-grid">
                {templates.slice(0, 3).map((item) => (
                  <button
                    type="button"
                    key={item.id}
                    aria-pressed={selectedTemplate?.id === item.id}
                    onClick={() => applyTemplate(item)}
                  >
                    <TemplateIcon id={item.id} />
                    <span>
                      <strong>{item.title}</strong>
                      <small>{item.description}</small>
                    </span>
                  </button>
                ))}
              </div>
              {saveMessage && <output className="composer-help">{saveMessage}</output>}
            </section>
            <details className="composer-advanced">
              <summary>
                <SlidersHorizontal size={16} aria-hidden />
                <span>Advanced</span>
                <span className="composer-advanced-hint">Verification, setup and cost</span>
                <ChevronDown className="composer-chevron" size={16} aria-hidden />
              </summary>
              <div className="composer-advanced-fields">
                <div className="composer-field">
                  <label htmlFor="verifyCommand">
                    Verify command <span>Optional</span>
                  </label>
                  <Input
                    id="verifyCommand"
                    name="verifyCommand"
                    aria-describedby="verify-command-help"
                    maxLength={2000}
                    value={verify}
                    onChange={(event) => setVerify(event.target.value)}
                    placeholder="npm test"
                  />
                  <small id="verify-command-help">
                    Runs after the task finishes. Use the command for this repository.
                  </small>
                </div>
                <div className="composer-field">
                  <label htmlFor="setupCommands">
                    Setup commands <span>Optional</span>
                  </label>
                  <Textarea
                    id="setupCommands"
                    name="setupCommands"
                    aria-describedby="setup-commands-help"
                    value={setup}
                    onChange={(event) => setSetup(event.target.value)}
                    rows={3}
                    maxLength={20010}
                    placeholder="npm ci"
                  />
                  <small id="setup-commands-help">
                    Run before the task. Enter up to 10 commands, one per line.
                  </small>
                </div>
                <div className="composer-cost">
                  <div>
                    <label htmlFor="maxCostUsd">Max cost (USD)</label>
                    <output htmlFor="maxCostUsd">{costText(cost)}</output>
                  </div>
                  <input
                    id="maxCostUsd"
                    name="maxCostUsd"
                    type="range"
                    min={Math.min(0.0001, maxCost)}
                    max={maxCost}
                    step="any"
                    value={cost}
                    onChange={(event) =>
                      setCost(
                        Number(Number(event.target.value).toFixed(4)) || Math.min(0.0001, maxCost),
                      )
                    }
                  />
                  <small>Account limit {costText(dailyCap)} per day. Resets at midnight UTC.</small>
                </div>
                {model && (
                  <div className="composer-model-details">
                    <p id="model-pricing">
                      ${model.input} input / ${model.output} output per 1M tokens
                      {provider === "openrouter" && " (routing limits)"}
                    </p>
                  </div>
                )}
              </div>
            </details>
            <p className="composer-help">
              {providerName[provider]} receives the task, relevant source code, and tool output.
            </p>
          </div>
        </div>
        <div className="new-run-actions composer-actions">
          <div className="composer-width">
            {error && (
              <p role="alert" className="composer-error">
                {error}
              </p>
            )}
            <div className="composer-footer">
              <div className="composer-footer-summary">
                <strong>
                  {model ? modelTitle(model) : modelName(defaultModel)} <span>·</span>{" "}
                  {costText(cost)} max
                </strong>
                {remaining !== undefined && <small>{costText(remaining)} available today</small>}
              </div>
              <Button
                type="button"
                variant="ghost"
                className="composer-save"
                disabled={!task.trim() || pending}
                onClick={() => {
                  setSaveMessage("");
                  setSaveOpen(true);
                }}
              >
                <BookmarkPlus aria-hidden /> <span>Save as template</span>
              </Button>
              <Button
                type="submit"
                className="composer-start"
                disabled={pending}
                aria-keyshortcuts="Control+Enter Meta+Enter"
              >
                {pending ? "Starting…" : "Start task"}
                <ArrowRight aria-hidden />
                <span className="composer-shortcut" aria-hidden>
                  <Kbd>⌘ / Ctrl Enter</Kbd>
                </span>
              </Button>
            </div>
          </div>
        </div>
      </form>
      {saveOpen && (
        <TemplateEditor
          initial={{
            prompt: task,
            maxCostUsd: cost,
            verifyCommand: verify,
            setupCommands: commands(setup),
          }}
          onClose={() => setSaveOpen(false)}
          onSave={(item) => {
            if (!library.save(item)) return false;
            setSaveOpen(false);
            setSaveMessage(`Saved “${item.title}” to Templates.`);
            return true;
          }}
        />
      )}
    </div>
  );
}

export function NewRun({ userId, templateId, ...props }: Props) {
  const library = useSavedTemplates(userId);
  const template = [...templates, ...library.saved].find(({ id }) => id === templateId);
  if (templateId?.startsWith("saved-") && !library.ready) {
    return (
      <div className="new-run-page task-composer-page">
        <div className="new-run-scroll composer-scroll">
          <div className="composer-width" aria-busy="true">
            <header className="composer-header">
              <h1 className="page-title">New task</h1>
            </header>
            <Skeleton className="h-44" />
          </div>
        </div>
      </div>
    );
  }
  return <RunForm key={templateId ?? ""} template={template} library={library} {...props} />;
}
