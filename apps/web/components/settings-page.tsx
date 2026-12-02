"use client";

import type { ModelProvider } from "@nanogent/core";
import {
  ArrowUpRight,
  Bell,
  Download,
  Keyboard,
  Palette,
  PanelLeft,
  Upload,
  UserRound,
} from "lucide-react";
import Link from "next/link";
import { type ReactNode, useId, useRef, useState } from "react";
import {
  densities,
  densityLabels,
  exportSettings,
  groupingLabels,
  groupings,
  importSettings,
  sidebarTaskLabels,
  sidebarTaskModes,
  taskLayoutLabels,
  taskLayouts,
  textSizes,
  themes,
  useSettings,
} from "@/lib/settings";
import { modelName, providerName } from "@/lib/types";
import { ProviderIcon } from "./provider-icon";
import { Segments } from "./segments";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Kbd, Select } from "./ui/primitives";

const sections = [
  { id: "appearance", title: "Appearance", icon: Palette },
  { id: "navigation", title: "Navigation", icon: PanelLeft },
  { id: "behavior", title: "Task preferences", icon: Bell },
  { id: "shortcuts", title: "Shortcuts", icon: Keyboard },
  { id: "accounts", title: "Accounts", icon: UserRound },
  { id: "transfer-settings", title: "Import and export", icon: Download },
] as const;

const shortcuts = [
  { label: "Open command palette", keys: ["Ctrl / ⌘", "K"] },
  { label: "Toggle sidebar", keys: ["Ctrl / ⌘", "B"] },
  { label: "New task", keys: ["N"] },
  { label: "Start task from the composer", keys: ["Ctrl / ⌘", "Enter"] },
  { label: "Cancel the current task", keys: ["Ctrl / ⌘", "."] },
];

function Setting({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <div className="settings-row">
      <div>
        <h3>{title}</h3>
        {description && <p>{description}</p>}
      </div>
      {children}
    </div>
  );
}

function Toggle({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  const helpId = useId();
  return (
    <label className="settings-row settings-toggle-row">
      <span>
        <span className="settings-label">{label}</span>
        <span id={helpId} className="settings-description">
          {description}
        </span>
      </span>
      <input
        type="checkbox"
        role="switch"
        className="settings-switch"
        aria-label={label}
        aria-describedby={helpId}
        aria-checked={checked}
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
    </label>
  );
}

type Model = { provider: ModelProvider; id: string; label?: string };
const modelKey = (model: Model) => `${model.provider}:${model.id}`;

export function SettingsPage({
  models,
  account,
  maxCost,
}: {
  models: Model[];
  account: { name: string; email: string };
  maxCost: number;
}) {
  const { settings, update, replace } = useSettings();
  const fileInput = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState(false);
  const selected = settings.defaultModel && modelKey(settings.defaultModel);
  const selectedModel = models.find((model) => modelKey(model) === selected);
  const cost =
    settings.defaultCostUsd === undefined ? undefined : Math.min(settings.defaultCostUsd, maxCost);

  function download() {
    const file = new Blob([exportSettings(settings)], { type: "application/json" });
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = "nanogent-settings.json";
    link.click();
    URL.revokeObjectURL(url);
  }

  const content: Record<(typeof sections)[number]["id"], ReactNode> = {
    appearance: (
      <>
        <Setting title="Theme">
          <Segments
            label="Theme"
            value={settings.theme}
            onChange={(theme) => update({ theme })}
            options={themes.map((value) => ({
              value,
              label: value === "dark" ? "Dark Modern" : "High contrast",
            }))}
          />
        </Setting>
        <Setting title="Text size">
          <Segments
            label="Text size"
            value={settings.textSize}
            onChange={(textSize) => update({ textSize })}
            options={textSizes.map((value) => ({
              value,
              label: value === "default" ? "Default" : "Large",
            }))}
          />
        </Setting>
        <Setting title="Density" description="Spacing in task lists and tables.">
          <Segments
            label="Density"
            value={settings.density}
            onChange={(density) => update({ density })}
            options={densities.map((value) => ({ value, label: densityLabels[value] }))}
          />
        </Setting>
        <Toggle
          label="Reduce motion"
          description="Minimize animations and transitions."
          checked={settings.reduceMotion}
          onChange={(reduceMotion) => update({ reduceMotion })}
        />
      </>
    ),
    navigation: (
      <>
        <Toggle
          label="Open tasks as tabs"
          description="Keep opened tasks in the tab strip."
          checked={settings.openTasksAsTabs}
          onChange={(openTasksAsTabs) => update({ openTasksAsTabs })}
        />
        <Setting title="Sidebar tasks">
          <Segments
            label="Sidebar tasks"
            value={settings.sidebarTasks}
            onChange={(sidebarTasks) => update({ sidebarTasks })}
            options={sidebarTaskModes.map((value) => ({ value, label: sidebarTaskLabels[value] }))}
          />
        </Setting>
        <Setting title="Group tasks">
          <Segments
            label="Task grouping"
            value={settings.taskGrouping}
            onChange={(taskGrouping) => update({ taskGrouping })}
            options={groupings.map((value) => ({ value, label: groupingLabels[value] }))}
          />
        </Setting>
      </>
    ),
    behavior: (
      <>
        <Setting
          title="Default task layout"
          description="The view that opens on desktop task pages."
        >
          <Segments
            label="Default task layout"
            value={settings.taskLayout}
            onChange={(taskLayout) => update({ taskLayout })}
            options={taskLayouts.map((value) => ({ value, label: taskLayoutLabels[value] }))}
          />
        </Setting>
        <Setting title="Default model" description="The model preselected for new tasks.">
          <Select
            aria-label="Default model"
            className="settings-model-select"
            value={selectedModel ? modelKey(selectedModel) : ""}
            onChange={(event) => {
              const option = models.find((model) => modelKey(model) === event.target.value);
              update({ defaultModel: option && { provider: option.provider, id: option.id } });
            }}
          >
            <option value="">Workspace default</option>
            {models.map((model) => (
              <option key={modelKey(model)} value={modelKey(model)}>
                {model.label ?? modelName(model.id)} · {providerName[model.provider]}
              </option>
            ))}
          </Select>
        </Setting>
        <Setting
          title="Default task budget"
          description={`USD per task. The workspace allows up to $${maxCost}.`}
        >
          <Input
            aria-label="Default task budget in USD"
            className="settings-budget-input"
            type="number"
            inputMode="decimal"
            min={0.0001}
            max={maxCost}
            step="any"
            key={cost ?? "automatic"}
            defaultValue={cost}
            placeholder={String(Math.min(0.1, maxCost))}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
            }}
            onBlur={(event) => {
              const input = event.currentTarget;
              const value = input.valueAsNumber;
              if (!input.value && !input.validity.badInput) update({ defaultCostUsd: undefined });
              else if (input.validity.valid) update({ defaultCostUsd: value });
              else input.value = cost === undefined ? "" : String(cost);
            }}
          />
        </Setting>
        <Toggle
          label="Follow live activity"
          description="Scroll to new activity as a task runs."
          checked={settings.autoFollow}
          onChange={(autoFollow) => update({ autoFollow })}
        />
        <Toggle
          label="Confirm before canceling"
          description="Ask before stopping an active task."
          checked={settings.confirmCancel}
          onChange={(confirmCancel) => update({ confirmCancel })}
        />
        <Toggle
          label="Task completion notifications"
          description="Show a notification in Nanogent when a task finishes."
          checked={settings.notifyOnFinish}
          onChange={(notifyOnFinish) => update({ notifyOnFinish })}
        />
      </>
    ),
    shortcuts: shortcuts.map(({ label, keys }) => (
      <Setting key={label} title={label}>
        <span className="settings-shortcuts">
          {keys.map((key) => (
            <Kbd key={key}>{key}</Kbd>
          ))}
        </span>
      </Setting>
    )),
    accounts: (
      <>
        <Setting title={account.name || "Signed-in account"} description={account.email}>
          <UserRound size={16} aria-hidden />
        </Setting>
        <Setting title="GitHub" description="Manage your connection and repository access.">
          <Button asChild variant="outline">
            <Link href="/projects">
              <ProviderIcon provider="github" /> Manage GitHub <ArrowUpRight aria-hidden />
            </Link>
          </Button>
        </Setting>
      </>
    ),
    "transfer-settings": (
      <>
        <Setting
          title="Settings file"
          description="Save a JSON copy of your preferences or load one from another browser."
        >
          <div className="settings-transfer-actions">
            <Button type="button" variant="outline" onClick={download}>
              <Download /> Export
            </Button>
            <Button type="button" variant="outline" onClick={() => fileInput.current?.click()}>
              <Upload /> Import
            </Button>
            <input
              hidden
              type="file"
              aria-label="Import settings file"
              ref={fileInput}
              accept=".json,application/json"
              onChange={async (event) => {
                const input = event.currentTarget;
                const file = input.files?.[0];
                input.value = "";
                if (!file) return;
                try {
                  if (file.size > 64_000) throw new Error();
                  replace(importSettings(await file.text()));
                  setError(false);
                  setMessage("Settings imported.");
                } catch {
                  setError(true);
                  setMessage("Could not import settings. Choose a valid Nanogent settings file.");
                }
              }}
            />
          </div>
        </Setting>
        {message && (
          <output className={error ? "text-error-copy" : "text-muted-foreground"}>{message}</output>
        )}
      </>
    ),
  };

  return (
    <div className="workspace-page settings-page">
      <header className="workspace-page-header">
        <div>
          <h1>Settings</h1>
          <p>Preferences apply immediately in this browser.</p>
        </div>
      </header>
      <div className="settings-layout">
        <nav aria-label="Settings sections" className="settings-nav">
          {sections.map(({ id, title, icon: Icon }) => (
            <a href={`#${id}`} key={id}>
              <Icon size={16} aria-hidden />
              {title}
            </a>
          ))}
        </nav>
        <div className="settings-content">
          {sections.map(({ id, title }) => (
            <section key={id} id={id} className="settings-section" aria-labelledby={`${id}-title`}>
              <h2 id={`${id}-title`}>{title}</h2>
              <div className="settings-rows">{content[id]}</div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
