import { expect, it, vi } from "vitest";
import { runtime } from "../../core/test/runtime.js";
import { builtInTools } from "../../harness/src/tools.js";
import { createModelBrain } from "../src/index.js";

const openAI = { id: "gpt-4.1-mini", label: "GPT", input: 0.4, output: 1.6, cacheRead: 0.1 };
const routed = { id: "google/gemini-4-hydrogen", label: "Gemini", input: 1.5, output: 7.5 };
const catalog = {
  NANOGENT_OPENAI_MODELS: JSON.stringify([openAI]),
  NANOGENT_OPENROUTER_MODELS: JSON.stringify([routed]),
};
const env = {
  ...catalog,
  NANOGENT_OPENAI_API_KEY: "test-only",
  NANOGENT_OPENROUTER_API_KEY: "test-only",
};
const reasoning = [{ type: "reasoning.encrypted", data: "signature" }];
const tool = (id: string, name: string, args: string) => ({
  id,
  type: "function",
  function: { name, arguments: args },
});
const answer = (model: string, call: ReturnType<typeof tool>, cost?: number) => ({
  id: `chat-${call.id}`,
  model,
  provider: "Google",
  choices: [
    {
      finish_reason: "tool_calls",
      message: {
        role: "assistant",
        content: null,
        reasoning_details: reasoning,
        tool_calls: [call],
      },
    },
  ],
  usage: {
    prompt_tokens: 100,
    completion_tokens: 20,
    prompt_tokens_details: { cached_tokens: 30 },
    cost,
  },
});

it("routes a model, replays its reasoning and tool history, and records provider charges", async () => {
  const first = answer(routed.id, tool("shell", "bash", '{"command":"pwd"}'), 0.002);
  const second = answer(routed.id, tool("done", "submit", '{"summary":"fixed"}'), 0.001);
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(first))
    .mockResolvedValueOnce(Response.json(second));
  const brain = createModelBrain(env, undefined, fetcher);
  const { ctx, sandbox, events } = runtime({ provider: "openrouter", model: routed.id });
  expect(
    await brain.run({
      ...ctx,
      tools: builtInTools(),
      history: [
        { role: "user", content: "Earlier task" },
        { role: "assistant", content: "Earlier result" },
        { role: "user", content: "Continue" },
      ],
    }),
  ).toEqual({ status: "submitted", summary: "fixed" });
  expect(sandbox.bash).toHaveBeenCalledOnce();
  expect(fetcher.mock.calls[0]?.[0]).toBe("https://openrouter.ai/api/v1/chat/completions");
  const request = JSON.parse(String(fetcher.mock.calls[1]?.[1]?.body));
  expect(request).toMatchObject({
    model: routed.id,
    provider: {
      data_collection: "deny",
      require_parameters: true,
      allow_fallbacks: false,
      max_price: { prompt: 1.5, completion: 7.5, request: 0 },
    },
    messages: [
      { role: "system" },
      { role: "user", content: "Earlier task" },
      { role: "assistant", content: "Earlier result" },
      { role: "user", content: "Continue" },
      first.choices[0]?.message,
      { role: "tool", tool_call_id: "shell", content: expect.stringContaining("passed") },
    ],
  });
  expect(ctx.budget.snapshot().usage).toEqual({
    input: 140,
    output: 40,
    cacheRead: 60,
    cacheWrite: 0,
    costUsd: 0.003,
  });
  expect(events.find((event) => event.type === "model.response")).toMatchObject({
    data: { model: routed.id, provider: "openrouter", upstreamProvider: "Google" },
  });
});

it("prices direct OpenAI usage including cache reads", async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json(answer(openAI.id, tool("done", "submit", '{"summary":"fixed"}'))),
    );
  const brain = createModelBrain(env, undefined, fetcher);
  const { ctx } = runtime({ provider: "openai", model: openAI.id });
  expect(await brain.run({ ...ctx, tools: builtInTools() })).toMatchObject({ status: "submitted" });
  expect(fetcher.mock.calls[0]?.[0]).toBe("https://api.openai.com/v1/chat/completions");
  expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).toMatchObject({
    model: openAI.id,
    store: false,
    service_tier: "default",
  });
  expect(ctx.budget.snapshot().usage.costUsd).toBeCloseTo(0.000063, 10);
});

it.each([
  undefined,
  2,
])("stops before tools when routed usage is missing or exceeds the budget (%s)", async (cost) => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json(answer(routed.id, tool("shell", "bash", '{"command":"pwd"}'), cost)),
    );
  const brain = createModelBrain(env, undefined, fetcher);
  const { ctx, sandbox } = runtime({ provider: "openrouter", model: routed.id });
  expect(await brain.run({ ...ctx, tools: builtInTools() })).toMatchObject({
    status: "failed",
    failureReason:
      cost === undefined ? "OpenRouter did not report the request cost" : "budget: maxCostUsd",
  });
  expect(sandbox.bash).not.toHaveBeenCalled();
});

it("rejects an unconfigured route and honors cancellation without a model call", async () => {
  const fetcher = vi.fn<typeof fetch>();
  const brain = createModelBrain(env, undefined, fetcher);
  const { ctx } = runtime({ provider: "openai", model: routed.id });
  expect(await brain.run({ ...ctx, tools: [] })).toMatchObject({ status: "failed" });
  const valid = runtime({ provider: "openai", model: openAI.id });
  valid.abort.abort();
  expect(await brain.run({ ...valid.ctx, tools: [] })).toMatchObject({ status: "canceled" });
  expect(fetcher).not.toHaveBeenCalled();
});
