"use client";

import { useMemo, useSyncExternalStore } from "react";
import { z } from "zod";
import { savedTemplateIdSchema, type TaskTemplate, templateSchema } from "./templates";

const eventName = "nanogent-templates-changed";
const savedTemplateSchema = templateSchema.extend({
  id: savedTemplateIdSchema,
  tags: z.tuple([z.literal("Saved")]),
});
const librarySchema = z.object({
  version: z.literal(1),
  templates: z.array(savedTemplateSchema).max(30),
});
const empty: TaskTemplate[] = [];

function read(raw: string | null): TaskTemplate[] {
  if (!raw || raw.length > 1_500_000) return empty;
  try {
    const parsed = librarySchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data.templates : empty;
  } catch {
    return empty;
  }
}

function subscribe(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener(eventName, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(eventName, callback);
  };
}

export function useSavedTemplates(userId: string) {
  const key = `nanogent-templates:${userId}`;
  function snapshot() {
    try {
      return localStorage.getItem(key) ?? "";
    } catch {
      return "";
    }
  }

  const raw = useSyncExternalStore(subscribe, snapshot, () => null);
  const saved = useMemo(() => read(raw), [raw]);

  function write(templates: TaskTemplate[]) {
    const library = librarySchema.safeParse({ version: 1, templates });
    if (!library.success) return false;
    try {
      localStorage.setItem(key, JSON.stringify(library.data));
      window.dispatchEvent(new Event(eventName));
      return true;
    } catch {
      return false;
    }
  }

  return {
    ready: raw !== null,
    saved,
    save(template: TaskTemplate) {
      const current = read(snapshot());
      const index = current.findIndex(({ id }) => id === template.id);
      const next = [...current];
      if (index === -1) next.unshift(template);
      else next[index] = template;
      return write(next);
    },
    remove(id: string) {
      return write(read(snapshot()).filter((template) => template.id !== id));
    },
  };
}
