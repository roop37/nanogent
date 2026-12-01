import { Check, CircleAlert, CircleX, Minus } from "lucide-react";
import { taskStatusLabel } from "@/lib/task-views";
import type { RunView } from "@/lib/types";
import { Spinner } from "./ui/primitives";

const colors: Record<string, string> = {
  queued: "text-neutral",
  running: "text-running",
  awaiting_approval: "text-warning",
  completed: "text-success",
  failed: "text-failed",
  canceled: "text-neutral",
};
export function StatusDot({ state }: { state: RunView["state"] }) {
  const Icon =
    state === "completed"
      ? Check
      : state === "failed"
        ? CircleX
        : state === "awaiting_approval"
          ? CircleAlert
          : state === "canceled"
            ? Minus
            : null;
  return (
    <span
      className={`status-icon inline-flex shrink-0 items-center ${colors[state] ?? "text-neutral"}`}
      aria-hidden="true"
    >
      {state === "running" ? (
        <Spinner />
      ) : Icon ? (
        <Icon size={14} />
      ) : (
        <span className="m-1 size-1.5 rounded-full bg-current" />
      )}
    </span>
  );
}
export function StatusBadge({
  state,
  verified,
}: {
  state: RunView["state"];
  verified?: boolean | undefined;
}) {
  return (
    <span className={`task-status ${colors[state] ?? "text-neutral"}`}>
      <StatusDot state={state} />
      <span>{taskStatusLabel(state, verified)}</span>
    </span>
  );
}
export const Status = StatusBadge;
