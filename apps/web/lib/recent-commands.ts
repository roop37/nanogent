import { z } from "zod";

const recentLimit = 3;
const commandIds = z.array(z.string().regex(/^[a-z-]{1,40}$/)).max(recentLimit);

export function readRecentCommands(value: string | null): string[] {
  try {
    return [...new Set(commandIds.parse(JSON.parse(value ?? "[]")))];
  } catch {
    return [];
  }
}

export function rememberCommand(recent: string[], id: string) {
  return [id, ...recent.filter((item) => item !== id)].slice(0, recentLimit);
}
