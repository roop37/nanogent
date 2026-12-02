"use client";

import {
  createContext,
  createElement,
  type ReactNode,
  useContext,
  useLayoutEffect,
  useState,
} from "react";
import { z } from "zod";

export const STORAGE_KEY = "nanogent-settings";
const version = 1;
export const densities = ["comfortable", "compact"] as const;
export const views = ["table", "board", "timeline"] as const;
export const filters = ["all", "active", "attention", "done", "failed"] as const;
export const sidebarTaskModes = ["active-recent", "active", "all"] as const;
export const groupings = ["status", "project", "flat"] as const;
export const taskLayouts = ["split", "review", "focus"] as const;
export const themes = ["dark", "contrast"] as const;
export const textSizes = ["default", "large"] as const;

export const settingsSchema = z.object({
  density: z.enum(densities).default("comfortable"),
  view: z.enum(views).default("table"),
  lastFilter: z.enum(filters).default("all"),
  taskGrouping: z.enum(groupings).default("status"),
  sidebarTasks: z.enum(sidebarTaskModes).default("active-recent"),
  openTasksAsTabs: z.boolean().default(true),
  reduceMotion: z.boolean().default(false),
  theme: z.enum(themes).default("dark"),
  textSize: z.enum(textSizes).default("default"),
  taskLayout: z.enum(taskLayouts).default("split"),
  autoFollow: z.boolean().default(true),
  confirmCancel: z.boolean().default(true),
  notifyOnFinish: z.boolean().default(false),
  defaultModel: z
    .object({
      provider: z.enum(["anthropic", "openai", "openrouter"]),
      id: z.string().min(1).max(200),
    })
    .optional(),
  defaultCostUsd: z.number().positive().optional(),
  sidebarWidth: z.number().int().min(240).max(320).default(272),
});
export type Settings = z.infer<typeof settingsSchema>;
export const defaults = settingsSchema.parse({});
const savedSettings = z.object({ version: z.literal(version), settings: settingsSchema });
const legacySettings = z.object({
  version: z.literal(0).optional(),
  density: settingsSchema.shape.density,
  view: settingsSchema.shape.view,
  sidebarWidth: z
    .number()
    .int()
    .transform((width) => Math.max(240, Math.min(320, width)))
    .optional(),
});

export function readSettings(value: string | null): Settings {
  try {
    const stored: unknown = JSON.parse(value ?? "null");
    const current = savedSettings.safeParse(stored);
    if (current.success) return current.data.settings;
    const legacy = legacySettings.safeParse(stored);
    if (legacy.success) return settingsSchema.parse(legacy.data);
  } catch {
    return defaults;
  }
  return defaults;
}

export function exportSettings(settings: Settings) {
  return JSON.stringify({ version, settings }, null, 2);
}

export function importSettings(json: string): Settings {
  return savedSettings.parse(JSON.parse(json)).settings;
}

const SettingsContext = createContext<{
  settings: Settings;
  ready: boolean;
  update: (patch: Partial<Settings>) => void;
  replace: (settings: Settings) => void;
}>({ settings: defaults, ready: false, update: () => {}, replace: () => {} });

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState(defaults);
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    try {
      setSettings(readSettings(localStorage.getItem(STORAGE_KEY)));
    } catch {
      // Preferences are still usable when storage is blocked.
    }
    setReady(true);
  }, []);
  useLayoutEffect(() => {
    const html = document.documentElement;
    html.dataset.density = settings.density;
    html.dataset.reduceMotion = String(settings.reduceMotion);
    html.dataset.theme = settings.theme;
    html.dataset.textSize = settings.textSize;
    if (ready) {
      try {
        localStorage.setItem(STORAGE_KEY, exportSettings(settings));
      } catch {
        // Keep the current preferences for this visit.
      }
    }
  }, [ready, settings]);
  return createElement(
    SettingsContext.Provider,
    {
      value: {
        settings,
        ready,
        update: (patch) => setSettings((current) => ({ ...current, ...patch })),
        replace: setSettings,
      },
    },
    children,
  );
}

export const useSettings = () => useContext(SettingsContext);

export const densityLabels = { comfortable: "Comfortable", compact: "Compact" } as const;
export const viewLabels = { table: "Table", board: "Board", timeline: "Timeline" } as const;
export const groupingLabels = { status: "By status", project: "By project", flat: "Flat" } as const;
export const taskLayoutLabels = { split: "Split", review: "Review", focus: "Focus" } as const;

export const sidebarTaskLabels = {
  "active-recent": "Active and recent",
  active: "Active only",
  all: "All",
} as const;
