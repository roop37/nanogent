import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import Anthropic from "@anthropic-ai/sdk";
import { compatibleModels, costUsd, PROVIDER_KEYS } from "@nanogent/config";
import type { AgentContext, AgentOutcome, Brain, Usage } from "@nanogent/core";

import { ChatCompletionsBrain } from "./chat-completions.js";
import { runModelLoop } from "./loop.js";

type StreamMethod = Anthropic["beta"]["messages"]["stream"];
export type MessageRequest = Parameters<StreamMethod>[0];
export { ChatCompletionsBrain };

export interface MessagesClient {
  stream(
    params: MessageRequest,
    options?: Parameters<StreamMethod>[1],
  ): Pick<ReturnType<StreamMethod>, "finalMessage">;
}

export class ClaudeBrain implements Brain {
  constructor(
    private readonly client: MessagesClient,
    private readonly retryDelayMs = 500,
    private readonly systemPrompt = readFileSync(
      new URL("../../../prompts/system.md", import.meta.url),
      "utf8",
    ),
  ) {}
  async run(ctx: AgentContext): Promise<AgentOutcome> {
    const history: Anthropic.Beta.Messages.BetaMessageParam[] = [...ctx.history];
    if (history.length === 0) history.push({ role: "user", content: ctx.spec.task });
    const fallback = ctx.spec.refusalFallback && !ctx.spec.model.startsWith("claude-haiku-");
    if (ctx.spec.refusalFallback && !fallback)
      await ctx.events.emit({
        type: "log",
        data: { level: "debug", message: "Refusal fallback is unsupported for Haiku; omitted." },
      });
    return runModelLoop(
      ctx,
      async () => {
        const params: MessageRequest = {
          model: ctx.spec.model,
          max_tokens: 32000,
          thinking: { type: "adaptive" },
          output_config: { effort: ctx.spec.effort },
          cache_control: { type: "ephemeral" },
          system: this.systemPrompt.replaceAll("/workspace", ctx.sandbox.workspace ?? "/workspace"),
          messages: [...history],
          tools: ctx.tools.flatMap((tool) => (tool.modelDefinition ? [tool.modelDefinition] : [])),
          ...(fallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" } : {}),
        };
        const message = await this.response(params, ctx.signal);
        history.push({ role: "assistant", content: message.content });
        const usage: Usage = {
          input: message.usage.input_tokens,
          output: message.usage.output_tokens,
          cacheRead: message.usage.cache_read_input_tokens ?? 0,
          cacheWrite: message.usage.cache_creation_input_tokens ?? 0,
          costUsd: 0,
        };
        usage.costUsd = costUsd(message.model, usage);
        return {
          messageId: message.id,
          model: message.model,
          provider: "anthropic",
          usage,
          stop: message.stop_reason,
          refusal: message.stop_details?.category ?? "unknown",
          calls: message.content.filter((block) => block.type === "tool_use"),
        };
      },
      (text) => history.push({ role: "user", content: text }),
      (results) =>
        history.push({
          role: "user",
          content: results.map(({ id, output, isError }) => ({
            type: "tool_result",
            tool_use_id: id,
            content: output,
            is_error: isError,
          })),
        }),
    );
  }
  private async response(
    params: MessageRequest,
    signal: AbortSignal,
  ): Promise<Anthropic.Beta.Messages.BetaMessage> {
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      try {
        return await this.client.stream(params, { signal }).finalMessage();
      } catch (error) {
        const retryable =
          error instanceof Anthropic.RateLimitError ||
          error instanceof Anthropic.InternalServerError ||
          error instanceof Anthropic.APIConnectionError ||
          error instanceof SyntaxError;
        if (!retryable || attempt >= 1 || signal.aborted) {
          if (error instanceof Anthropic.APIError)
            throw new Error(`model API error: ${error.status ?? "connection"}`);
          throw error;
        }
        await delay(this.retryDelayMs * 2 ** attempt, undefined, { signal });
      }
    }
  }
}

export function createModelBrain(
  env: Record<string, string | undefined>,
  anthropicClient?: MessagesClient,
  fetcher?: typeof fetch,
): Brain {
  const apiKey = env.NANOGENT_ANTHROPIC_API_KEY?.trim();
  const claude = anthropicClient
    ? new ClaudeBrain(anthropicClient)
    : apiKey && new ClaudeBrain(new Anthropic({ apiKey, maxRetries: 0 }).beta.messages);
  const models = new Map(
    compatibleModels(env).map((model) => [`${model.provider}:${model.id}`, model]),
  );
  return {
    async run(ctx) {
      const provider = ctx.spec.provider ?? "anthropic";
      if (provider === "anthropic") {
        if (claude) return claude.run(ctx);
        return {
          status: "failed",
          summary: "",
          failureReason: "Anthropic is unavailable on this runner.",
        };
      }
      const model = models.get(`${provider}:${ctx.spec.model}`);
      const apiKey = env[PROVIDER_KEYS[provider]]?.trim();
      if (!model || !apiKey)
        return {
          status: "failed",
          summary: "",
          failureReason: "The selected model is unavailable on this runner.",
        };
      return new ChatCompletionsBrain(model, apiKey, fetcher).run(ctx);
    },
  };
}
