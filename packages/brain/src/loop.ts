import {
  type AgentContext,
  type AgentOutcome,
  capOutput,
  type ModelProvider,
  type Usage,
} from "@nanogent/core";

type ToolResult = { id: string; output: string; isError: boolean };
type ModelTurn = {
  messageId: string;
  model: string;
  provider: ModelProvider;
  upstreamProvider?: string;
  usage: Usage;
  stop: string | null;
  refusal?: string;
  calls: readonly { id: string; name: string; input: unknown }[];
};

async function checkBudget(ctx: AgentContext): Promise<void> {
  ctx.signal.throwIfAborted();
  const check = ctx.budget.check();
  if (!check.ok) {
    const s = ctx.budget.snapshot();
    const actual = {
      maxTurns: s.turns,
      maxToolCalls: s.toolCalls,
      maxCostUsd: s.usage.costUsd,
      maxInputTokens: s.usage.input + s.usage.cacheRead + s.usage.cacheWrite,
      maxOutputTokens: s.usage.output,
      maxWallClockSec: s.elapsedMs / 1000,
      commandTimeoutSec: 0,
      maxToolOutputBytes: 0,
    }[check.reason];
    await ctx.events.emit({
      type: "budget.exceeded",
      data: { reason: check.reason, limit: ctx.limits[check.reason], actual },
    });
    throw new Error(`budget: ${check.reason}`);
  }
}
export async function runModelLoop(
  ctx: AgentContext,
  respond: () => Promise<ModelTurn>,
  appendReminder: (text: string) => void,
  appendResults: (results: ToolResult[]) => void,
): Promise<AgentOutcome> {
  let nudged = false;
  try {
    while (true) {
      await checkBudget(ctx);
      ctx.budget.recordTurn();
      const { stop, refusal, calls, ...event } = await respond();
      ctx.budget.recordUsage(event.usage);
      await ctx.events.emit({ type: "model.response", data: event });
      await checkBudget(ctx);
      if (stop === "max_tokens")
        return { status: "failed", summary: "", failureReason: "max_tokens: truncated response" };
      if (stop === "refusal")
        return { status: "failed", summary: "", failureReason: `refusal: ${refusal ?? "unknown"}` };
      if (stop === "pause_turn") continue;
      if (stop === "end_turn") {
        if (nudged)
          return { status: "failed", summary: "", failureReason: "No submit after reminder" };
        appendReminder("Please finish the task and call submit with the requested deliverable.");
        nudged = true;
        continue;
      }
      if (stop !== "tool_use")
        return { status: "failed", summary: "", failureReason: `Unexpected stop reason: ${stop}` };
      if (calls.length === 0) throw new Error("tool_use response has no tool calls");
      const results: ToolResult[] = [];
      let submitted: string | undefined;
      for (const call of calls) {
        await checkBudget(ctx);
        const started = performance.now();
        const tool = ctx.tools.find((candidate) => candidate.name === call.name);
        ctx.budget.recordToolCall();
        await ctx.events.emit({
          type: "tool.call",
          data: {
            toolCallId: call.id,
            name: call.name,
            risk: tool?.risk ?? "external",
            input: call.input === undefined ? null : JSON.parse(JSON.stringify(call.input)),
          },
        });
        let output: string;
        let isError = false;
        try {
          if (submitted !== undefined)
            throw new Error("Run already submitted; subsequent tools were not executed");
          if (!tool) throw new Error("Unknown tool");
          const parsed = tool.inputSchema.safeParse(call.input);
          if (!parsed.success) {
            const fields = parsed.error.issues.map(
              (i) => `${i.path.join(".") || "input"}: ${i.message}`,
            );
            throw new Error(`Invalid tool input (${fields.join("; ")})`);
          }
          output = await tool.run(parsed.data, {
            runId: ctx.spec.id,
            sandbox: ctx.sandbox,
            limits: ctx.limits,
            budget: ctx.budget,
            events: ctx.events,
            signal: ctx.signal,
          });
          if (call.name === "submit") submitted = output;
        } catch (error) {
          isError = true;
          output = error instanceof Error ? error.message : "Tool failed";
        }
        const capped = capOutput(output, ctx.limits.maxToolOutputBytes);
        results.push({
          id: call.id,
          output: capped.text,
          isError,
        });
        await ctx.events.emit({
          type: "tool.result",
          data: {
            toolCallId: call.id,
            output: capped.text,
            isError,
            truncated: capped.truncated || output.includes("[truncated]"),
            durationMs: performance.now() - started,
          },
        });
        await checkBudget(ctx);
      }
      appendResults(results);
      if (submitted !== undefined) return { status: "submitted", summary: submitted };
    }
  } catch (error) {
    return {
      status: ctx.signal.aborted ? "canceled" : "failed",
      summary: "",
      failureReason: error instanceof Error ? error.message : "Brain failed",
    };
  }
}
