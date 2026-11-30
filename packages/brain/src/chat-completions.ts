import { readFileSync } from "node:fs";
import { type CompatibleModel, compatibleCost } from "@nanogent/config";
import type { AgentContext, AgentOutcome, Brain, Tool } from "@nanogent/core";
import { z } from "zod";
import { runModelLoop } from "./loop.js";

const endpoints = {
  openai: "https://api.openai.com/v1/chat/completions",
  openrouter: "https://openrouter.ai/api/v1/chat/completions",
};
const call = z.looseObject({
  id: z.string().min(1).max(240),
  type: z.literal("function"),
  function: z.looseObject({ name: z.string().min(1).max(100), arguments: z.string().max(250_000) }),
});
const tokens = z.int().nonnegative();
const completion = z.object({
  id: z.string().min(1).max(250),
  model: z.string().min(1).max(250),
  provider: z.string().min(1).max(100).nullish(),
  choices: z.tuple([
    z.object({
      finish_reason: z.string().max(80).nullable(),
      message: z.object({
        role: z.literal("assistant"),
        content: z.string().nullish(),
        refusal: z.string().nullish(),
        tool_calls: z.array(call).max(64).nullish(),
        reasoning: z.string().nullish(),
        reasoning_content: z.string().nullish(),
        reasoning_details: z.array(z.unknown()).nullish(),
      }),
    }),
  ]),
  usage: z.object({
    prompt_tokens: tokens,
    completion_tokens: tokens,
    prompt_tokens_details: z
      .object({
        cached_tokens: tokens.nullish(),
        cache_write_tokens: tokens.nullish(),
      })
      .nullish(),
    cost: z.number().finite().nonnegative().nullish(),
  }),
});

function functionTool(tool: Tool) {
  const { $schema: _, ...schema } = z.toJSONSchema(tool.inputSchema, { io: "input" });
  if (tool.name === "bash") {
    return {
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters: {
          type: "object",
          additionalProperties: false,
          properties: { command: { type: "string" }, restart: { type: "boolean" } },
        },
      },
    };
  }
  if (tool.name === "str_replace_based_edit_tool") {
    return {
      type: "function",
      function: {
        name: tool.name,
        description: `${tool.description} view accepts view_range; create needs file_text; str_replace needs old_str and accepts new_str; insert needs insert_line and insert_text.`,
        parameters: {
          type: "object",
          additionalProperties: false,
          required: ["command", "path"],
          properties: {
            command: { type: "string", enum: ["view", "create", "str_replace", "insert"] },
            path: { type: "string" },
            view_range: { type: "array", items: { type: "integer" }, minItems: 2, maxItems: 2 },
            file_text: { type: "string" },
            old_str: { type: "string" },
            new_str: { type: "string" },
            insert_line: { type: "integer", minimum: 0 },
            insert_text: { type: "string" },
          },
        },
      },
    };
  }
  return {
    type: "function",
    function: { name: tool.name, description: tool.description, parameters: schema },
  };
}

async function readCompletion(response: Response) {
  const reader = response.body?.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  if (!reader) throw new Error("Missing model response");
  for (;;) {
    const item = await reader.read();
    if (item.done) break;
    bytes += item.value.byteLength;
    if (bytes > 2 * 1024 * 1024) {
      await reader.cancel();
      throw new Error("Model response exceeds the size limit");
    }
    chunks.push(item.value);
  }
  try {
    return completion.parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
  } catch {
    throw new Error("Invalid model response or missing usage");
  }
}

function toolInput(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

const stopReasons = new Map([
  ["stop", "end_turn"],
  ["length", "max_tokens"],
  ["content_filter", "refusal"],
  ["tool_calls", "tool_use"],
]);

export class ChatCompletionsBrain implements Brain {
  constructor(
    private readonly model: CompatibleModel,
    private readonly apiKey: string,
    private readonly fetcher: typeof fetch = fetch,
    private readonly systemPrompt = readFileSync(
      new URL("../../../prompts/system.md", import.meta.url),
      "utf8",
    ),
  ) {}

  async run(ctx: AgentContext): Promise<AgentOutcome> {
    const history: object[] = [
      {
        role: "system",
        content: this.systemPrompt.replaceAll("/workspace", ctx.sandbox.workspace ?? "/workspace"),
      },
    ];
    for (const { role, content } of ctx.history) {
      if (typeof content !== "string")
        return {
          status: "failed",
          summary: "",
          failureReason: "Unsupported starting conversation",
        };
      history.push({ role, content });
    }
    if (ctx.history.length === 0) history.push({ role: "user", content: ctx.spec.task });
    const tools = ctx.tools.map(functionTool);
    const { id, provider } = this.model;
    return runModelLoop(
      ctx,
      async () => {
        const budget = ctx.budget.snapshot();
        const remainingTime = Math.max(
          1,
          Math.ceil(ctx.limits.maxWallClockSec * 1000 - budget.elapsedMs),
        );
        const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(remainingTime)]);
        const remainingCost = ctx.limits.maxCostUsd - budget.usage.costUsd;
        const affordableTokens =
          this.model.output > 0
            ? Math.max(1, Math.floor((remainingCost * 1_000_000) / this.model.output))
            : 32000;
        const remainingTokens = Math.min(
          32000,
          ctx.limits.maxOutputTokens - budget.usage.output,
          affordableTokens,
        );
        const response = await this.fetcher(endpoints[provider], {
          method: "POST",
          headers: { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            model: id,
            messages: history,
            tools,
            max_completion_tokens: remainingTokens,
            ...(provider === "openai"
              ? { store: false, service_tier: "default" }
              : {
                  provider: {
                    data_collection: "deny",
                    require_parameters: true,
                    allow_fallbacks: false,
                    max_price: {
                      prompt: this.model.input,
                      completion: this.model.output,
                      request: 0,
                    },
                  },
                }),
          }),
          redirect: "error",
          signal,
        }).catch(() => {
          throw new Error("Model API connection failed");
        });
        if (!response.ok) {
          await response.body?.cancel().catch(() => undefined);
          throw new Error(`model API error: ${response.status}`);
        }
        const result = await readCompletion(response);
        const { message, finish_reason: reason } = result.choices[0];
        const { reasoning, reasoning_content, reasoning_details, refusal, ...assistant } = message;
        history.push(
          provider === "openrouter"
            ? {
                ...assistant,
                ...((reasoning ?? reasoning_content) != null && {
                  reasoning: reasoning ?? reasoning_content,
                }),
                ...(reasoning_details !== undefined && { reasoning_details }),
              }
            : assistant,
        );
        const stats = result.usage;
        const cacheRead = Math.min(
          stats.prompt_tokens,
          stats.prompt_tokens_details?.cached_tokens ?? 0,
        );
        const cacheWrite = Math.min(
          stats.prompt_tokens - cacheRead,
          stats.prompt_tokens_details?.cache_write_tokens ?? 0,
        );
        const usage = {
          input: stats.prompt_tokens - cacheRead - cacheWrite,
          output: stats.completion_tokens,
          cacheRead,
          cacheWrite,
        };
        const costUsd = provider === "openrouter" ? stats.cost : compatibleCost(this.model, usage);
        if (costUsd == null) throw new Error("OpenRouter did not report the request cost");
        const calls = message.tool_calls ?? [];
        const duplicateCalls = new Set(calls.map(({ id }) => id)).size !== calls.length;
        return {
          messageId: result.id,
          model: result.model,
          provider,
          ...(provider === "openrouter" &&
            result.provider && { upstreamProvider: result.provider }),
          usage: { ...usage, costUsd },
          stop: refusal
            ? "refusal"
            : duplicateCalls
              ? "duplicate tool calls"
              : (stopReasons.get(reason ?? "") ?? "unknown"),
          calls: calls.map(({ id, function: tool }) => ({
            id,
            name: tool.name,
            input: toolInput(tool.arguments),
          })),
        };
      },
      (text) => history.push({ role: "user", content: text }),
      (results) =>
        history.push(
          ...results.map(({ id, output, isError }) => ({
            role: "tool",
            tool_call_id: id,
            content: isError ? `Error: ${output}` : output,
          })),
        ),
    );
  }
}
