"use client";

import { Download, Upload } from "lucide-react";
import { useRef, useState } from "react";
import {
  densities,
  densityLabels,
  exportSettings,
  groupingLabels,
  groupings,
  importSettings,
  useSettings,
} from "@/lib/settings";
import { Segments } from "./segments";
import { Button } from "./ui/button";

export function SettingsPage() {
  const { settings, update, replace } = useSettings();
  const fileInput = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState(false);

  function download() {
    const file = new Blob([exportSettings(settings)], { type: "application/json" });
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = "nanogent-settings.json";
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="workspace-page settings-page">
      <header className="workspace-page-header">
        <div>
          <h1>Settings</h1>
          <p>Preferences apply immediately in this browser.</p>
        </div>
      </header>
      <section className="settings-section" aria-labelledby="appearance">
        <h2 id="appearance">Appearance</h2>
        <div className="settings-rows">
          <div className="settings-row">
            <div>
              <h3>Density</h3>
              <p>Adjust the spacing in lists and tables.</p>
            </div>
            <Segments
              label="Density"
              value={settings.density}
              onChange={(density) => update({ density })}
              options={densities.map((value) => ({ value, label: densityLabels[value] }))}
            />
          </div>
          <label className="settings-row">
            <span>
              <span className="settings-label">Reduce motion</span>
              <span className="settings-description">Turn off animations and transitions.</span>
            </span>
            <input
              type="checkbox"
              role="switch"
              className="settings-switch"
              aria-label="Reduce motion"
              aria-checked={settings.reduceMotion}
              checked={settings.reduceMotion}
              onChange={(event) => update({ reduceMotion: event.target.checked })}
            />
          </label>
        </div>
      </section>
      <section className="settings-section" aria-labelledby="navigation">
        <h2 id="navigation">Navigation</h2>
        <div className="settings-rows">
          <label className="settings-row">
            <span>
              <span className="settings-label">Open tasks as tabs</span>
              <span className="settings-description">Keep opened tasks in the editor strip.</span>
            </span>
            <input
              type="checkbox"
              role="switch"
              className="settings-switch"
              aria-label="Open tasks as tabs"
              aria-checked={settings.openTasksAsTabs}
              checked={settings.openTasksAsTabs}
              onChange={(event) => update({ openTasksAsTabs: event.target.checked })}
            />
          </label>
          <div className="settings-row">
            <div>
              <h3>Group tasks</h3>
              <p>Choose how tasks are arranged in the sidebar.</p>
            </div>
            <Segments
              label="Task grouping"
              value={settings.taskGrouping}
              onChange={(taskGrouping) => update({ taskGrouping })}
              options={groupings.map((value) => ({ value, label: groupingLabels[value] }))}
            />
          </div>
        </div>
      </section>
      <section className="settings-section" aria-labelledby="transfer-settings">
        <h2 id="transfer-settings">Export and import</h2>
        <div className="settings-transfer">
          <div className="settings-row">
            <div>
              <h3>Settings file</h3>
              <p>Save a JSON copy of your preferences or load one from another browser.</p>
            </div>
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
          </div>
          {message && (
            <output className={error ? "text-error-copy" : "text-muted-foreground"}>
              {message}
            </output>
          )}
        </div>
      </section>
    </div>
  );
}
