"use client";

import type { ModelProvider } from "@nanogent/core";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

type Submission = ({ repoUrl: string } | { projectId: string; sessionId?: string }) & {
  task: string;
  maxCostUsd: number;
  model?: string;
  provider?: ModelProvider;
  setupCommands?: string[];
  verifyCommand?: string;
};

export function useTaskSubmission() {
  const router = useRouter();
  const submitting = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(input: Submission) {
    if (submitting.current) return;
    submitting.current = true;
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      const data = await response.json();
      if (response.ok) {
        router.push(`/runs/${data.id}${data.warning ? "?dispatch=pending" : ""}`);
        return;
      }
      setError(data.error ?? "Could not submit the task.");
    } catch {
      setError("Connection failed. Check your tasks before trying again.");
    }
    submitting.current = false;
    setPending(false);
  }

  return { submit, pending, error, setError };
}
