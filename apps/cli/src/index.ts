import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { createModelBrain, type MessagesClient } from "@nanogent/brain";
import {
  compatibleModels,
  loadConfig,
  PROVIDER_KEYS,
  requireAnthropicApiKey,
} from "@nanogent/config";
import { LocalController } from "@nanogent/controller";
import {
  createRunId,
  DEFAULT_LIMITS,
  ModelProviderSchema,
  type RunEvent,
  type RunResult,
  RunSpecSchema,
  redact,
  type SandboxProvider,
} from "@nanogent/core";
import {
  type Change,
  checkTasks,
  compareReference,
  type EvalTask,
  evalProtocol,
  loadTasks,
  runEval,
  summarize,
  toMarkdown,
  verifyHidden,
} from "@nanogent/evals";
import { DockerSandboxProvider } from "@nanogent/sandbox";
import { JsonlRunStore } from "@nanogent/store";

export interface CliDeps {
  env?: NodeJS.ProcessEnv;
  client?: MessagesClient;
  provider?: SandboxProvider;
  write?: (text: string) => void;
  signal?: AbortSignal;
}
function eventLine(event: RunEvent, cost: number): string {
  const prefix = `${event.seq} ${event.type}`;
  if (event.type === "tool.call")
    return `${prefix} ${event.data.name} ${JSON.stringify(event.data.input).slice(0, 120)} $${cost.toFixed(4)}`;
  if (event.type === "model.response") return `${prefix} ${event.data.model} $${cost.toFixed(4)}`;
  if (event.type === "run.state_changed") return `${prefix} ${event.data.to}`;
  return prefix;
}
function summary(result: RunResult): string {
  return `${result.status}: ${result.summary}\n${result.verified ? "Verified: PASS" : result.verify ? "Verified: FAIL" : "UNVERIFIED: no harness verification"}\n${result.failureReason ?? ""}\n${result.verify?.output ?? ""}\nCost: $${result.usage.costUsd.toFixed(4)}\n${result.diff}\n`;
}
export async function runCli(args: string[], deps: CliDeps = {}): Promise<number> {
  const write = deps.write ?? ((text: string) => process.stdout.write(text));
  const parsed = parseArgs({
    args,
    allowPositionals: true,
    options: {
      repo: { type: "string" },
      task: { type: "string" },
      verify: { type: "string" },
      setup: { type: "string", multiple: true },
      model: { type: "string" },
      provider: { type: "string" },
      effort: { type: "string" },
      fallback: { type: "string" },
      "max-cost": { type: "string" },
      "max-turns": { type: "string" },
      json: { type: "boolean" },
      "max-age": { type: "string" },
      ref: { type: "string" },
      tasks: { type: "string" },
      only: { type: "string" },
      repeat: { type: "string" },
      concurrency: { type: "string" },
      out: { type: "string" },
      check: { type: "boolean" },
      reference: { type: "string" },
      against: { type: "string" },
    },
  });
  const env = { ...(deps.env ?? process.env) };
  const providerResult = ModelProviderSchema.safeParse(parsed.values.provider ?? "anthropic");
  if (!providerResult.success) throw new Error("Unknown model provider");
  const modelProvider = providerResult.data;
  if (modelProvider === "anthropic" && parsed.values.model !== undefined)
    env.NANOGENT_MODEL = parsed.values.model;
  const compatible =
    modelProvider === "anthropic"
      ? undefined
      : compatibleModels(env).find(
          (model) => model.provider === modelProvider && model.id === parsed.values.model,
        );
  if (modelProvider !== "anthropic" && !compatible)
    throw new Error("Choose a configured model with --model for this provider");
  if (parsed.values.effort !== undefined) env.NANOGENT_EFFORT = parsed.values.effort;
  if (parsed.values.fallback !== undefined) env.NANOGENT_REFUSAL_FALLBACK = parsed.values.fallback;
  const config = loadConfig(env);
  const model = compatible?.id ?? config.model;
  const selection = { model, ...(modelProvider !== "anthropic" && { provider: modelProvider }) };
  const secrets = [config.apiKey, ...Object.values(PROVIDER_KEYS).map((name) => env[name])].flatMap(
    (key) => (key?.trim() ? [key.trim()] : []),
  );
  const store = new JsonlRunStore(config.home, secrets);
  const brain = () => {
    if (modelProvider === "anthropic" && !deps.client) requireAnthropicApiKey(config);
    if (modelProvider !== "anthropic" && !env[PROVIDER_KEYS[modelProvider]]?.trim())
      throw new Error(`${PROVIDER_KEYS[modelProvider]} is required for this provider`);
    return createModelBrain(env, deps.client);
  };
  const [command, id] = parsed.positionals;
  if (command === "list") {
    for (const record of await store.list())
      write(
        parsed.values.json
          ? `${JSON.stringify(record)}\n`
          : `${record.spec.id} ${record.state} ${record.spec.task.replaceAll(/\s+/g, " ").slice(0, 100)}\n`,
      );
    return 0;
  }
  if (command === "show") {
    if (!id) throw new Error("show requires a run ID");
    const record = await store.get(id);
    if (!record) throw new Error("Run not found");
    write(
      parsed.values.json
        ? `${JSON.stringify(record)}\n`
        : record.result
          ? summary(record.result)
          : `${record.state}\n`,
    );
    return 0;
  }
  if (command === "gc") {
    const count = await new DockerSandboxProvider().gc(Number(parsed.values["max-age"] ?? 3600));
    write(
      `${parsed.values.json ? JSON.stringify({ removed: count }) : `Removed ${count} sandboxes`}\n`,
    );
    return 0;
  }
  if (command === "eval") {
    const provider = deps.provider ?? new DockerSandboxProvider();
    const tasks = await loadTasks(
      parsed.values.tasks ?? "evals/tasks",
      parsed.values.only?.split(",").map((s) => s.trim()),
    );
    const concurrency = Number(parsed.values.concurrency ?? 2);
    if (!Number.isSafeInteger(concurrency) || concurrency < 1)
      throw new Error("--concurrency must be a positive integer");
    const { reference, against, check } = parsed.values;
    if ((reference === undefined) !== (against === undefined) || (check && reference !== undefined))
      throw new Error("Use --reference and --against together, separately from --check");
    const grade = (task: EvalTask, change: Change) => verifyHidden(task, change, provider);
    if (parsed.values.check) {
      const checks = await checkTasks(tasks, grade, concurrency);
      for (const c of checks)
        write(
          `${c.baselineFails && c.solutionPasses ? "ok  " : "BAD "} ${c.taskId}${c.baselineFails ? "" : " (passes without changes)"}${c.solutionPasses ? "" : " (solution fails)"}${c.detail ? ` ${c.detail}` : ""}\n`,
        );
      return checks.every((c) => c.baselineFails && c.solutionPasses) ? 0 : 1;
    }
    const maxCost = Number(parsed.values["max-cost"] ?? 0.5);
    const repeat = Number(parsed.values.repeat ?? 1);
    const protocol = await evalProtocol(tasks, {
      model,
      maxCostUsd: maxCost,
      repeat,
    });
    if (reference !== undefined && against !== undefined) {
      const comparison = await compareReference({
        tasks,
        protocol,
        reportPath: against,
        referenceDir: reference,
        grade,
      });
      const json = `${JSON.stringify(comparison, null, 2)}\n`;
      if (parsed.values.out) {
        await mkdir(parsed.values.out, { recursive: true });
        await writeFile(join(parsed.values.out, "comparison.json"), json);
      }
      write(json);
      return 0;
    }
    const startedAt = new Date().toISOString();
    const controller = new LocalController(store, brain(), provider);
    const attempts = await runEval({
      tasks,
      repeat,
      concurrency,
      grade,
      runTask: async (task) => {
        const spec = RunSpecSchema.parse({
          id: createRunId(),
          repo: { localPath: task.repoDir },
          task: task.instruction,
          setupCommands: task.setup,
          verifyCommand: task.verify,
          ...selection,
          effort: config.effort,
          refusalFallback: modelProvider === "anthropic" && config.refusalFallback,
          limits: {
            ...DEFAULT_LIMITS,
            maxCostUsd: maxCost,
            ...(parsed.values["max-turns"] && { maxTurns: Number(parsed.values["max-turns"]) }),
          },
        });
        const runId = await controller.submit(spec);
        let result: RunResult | undefined;
        for await (const event of controller.watch(runId))
          if (event.type === "run.result") result = event.data;
        if (!result) throw new Error(`Run ${runId} ended without a result`);
        return { runId, result };
      },
      onAttempt: (a) =>
        write(
          `${a.passed ? "pass" : "fail"} ${a.taskId} #${a.attempt} $${a.costUsd.toFixed(4)} ${(a.durationMs / 1000).toFixed(1)}s${a.passed ? "" : ` ${a.gradingError ?? a.failureReason ?? ""}`}\n`,
        ),
    });
    const report = summarize(attempts, { model, effort: config.effort, startedAt });
    const modelPath =
      modelProvider === "anthropic"
        ? model
        : `${modelProvider}-${model.replaceAll("/", "_").replaceAll(":", "_")}`;
    const out =
      parsed.values.out ??
      join(config.home, "evals", `${startedAt.replaceAll(/[:.]/g, "-")}-${modelPath}`);
    await mkdir(out, { recursive: true });
    await writeFile(
      join(out, "report.json"),
      `${JSON.stringify({ provider: modelProvider, protocol, report, attempts }, null, 2)}\n`,
    );
    const markdown = toMarkdown(report, attempts);
    await writeFile(join(out, "report.md"), markdown);
    write(parsed.values.json ? `${JSON.stringify(report)}\n` : `\n${markdown}\nSaved to ${out}\n`);
    return 0;
  }
  if (command !== "run" || !parsed.values.repo || !parsed.values.task)
    throw new Error(
      'Usage: nanogent run --repo <url|path> --task "text" [--verify "cmd"] [--setup "cmd"]',
    );
  const repo = /^https?:\/\//.test(parsed.values.repo)
    ? { url: parsed.values.repo }
    : { localPath: parsed.values.repo };
  const spec = RunSpecSchema.parse({
    id: createRunId(),
    repo: { ...repo, ...(parsed.values.ref && { ref: parsed.values.ref }) },
    task: parsed.values.task,
    setupCommands: parsed.values.setup ?? [],
    ...(parsed.values.verify && { verifyCommand: parsed.values.verify }),
    ...selection,
    effort: config.effort,
    refusalFallback: modelProvider === "anthropic" && config.refusalFallback,
    limits: {
      ...DEFAULT_LIMITS,
      ...(parsed.values["max-cost"] && { maxCostUsd: Number(parsed.values["max-cost"]) }),
      ...(parsed.values["max-turns"] && { maxTurns: Number(parsed.values["max-turns"]) }),
    },
  });
  const controller = new LocalController(
    store,
    brain(),
    deps.provider ?? new DockerSandboxProvider(),
  );
  const runId = await controller.submit(spec);
  let cancelError: unknown;
  const cancel = () => {
    void controller.cancel(runId).catch((error: unknown) => {
      cancelError = error;
    });
  };
  deps.signal?.addEventListener("abort", cancel, { once: true });
  if (deps.signal?.aborted) cancel();
  let cost = 0;
  let result: RunResult | undefined;
  try {
    for await (const event of controller.watch(runId)) {
      if (event.type === "model.response") cost += event.data.usage.costUsd;
      if (event.type === "run.result") result = event.data;
      write(parsed.values.json ? `${JSON.stringify(event)}\n` : `${eventLine(event, cost)}\n`);
    }
  } finally {
    deps.signal?.removeEventListener("abort", cancel);
  }
  if (cancelError) throw cancelError;
  if (!result) throw new Error("Run ended without a result");
  if (!parsed.values.json) write(redact(summary(result)));
  return result.verified ? 0 : 1;
}
