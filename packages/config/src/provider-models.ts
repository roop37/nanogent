import { ModelIdSchema, type TokenUsage } from "@nanogent/core";
import { z } from "zod";

export const COMPATIBLE_PROVIDERS = ["openai", "openrouter"] as const;
export type CompatibleProvider = (typeof COMPATIBLE_PROVIDERS)[number];
export const PROVIDER_KEYS = {
  openai: "NANOGENT_OPENAI_API_KEY",
  openrouter: "NANOGENT_OPENROUTER_API_KEY",
} as const satisfies Record<CompatibleProvider, string>;

const price = z.number().finite().nonnegative().max(10_000);
const modelSchema = z.strictObject({
  id: ModelIdSchema,
  label: z.string().trim().min(1).max(100),
  input: price,
  output: price,
  cacheRead: price.optional(),
  cacheWrite: price.optional(),
});
export type CompatibleModel = z.infer<typeof modelSchema> & { provider: CompatibleProvider };

export function compatibleModels(env: Record<string, string | undefined>): CompatibleModel[] {
  return COMPATIBLE_PROVIDERS.flatMap((provider) => {
    const setting = provider === "openai" ? "NANOGENT_OPENAI_MODELS" : "NANOGENT_OPENROUTER_MODELS";
    const raw = env[setting];
    if (raw === undefined) return [];
    try {
      if (raw.length > 40_000) throw new Error();
      const models = z.array(modelSchema).max(100).parse(JSON.parse(raw));
      const ids = new Set(models.map(({ id }) => id));
      if (
        ids.size !== models.length ||
        models.some(({ id }) =>
          provider === "openai"
            ? !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id)
            : !/^[a-z0-9][a-z0-9-]*\/[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(id) ||
              id.startsWith("openrouter/"),
        )
      )
        throw new Error();
      return models.map((model) => ({ ...model, provider }));
    } catch {
      throw new Error(`Invalid ${setting} configuration`);
    }
  });
}

export function compatibleCost(model: CompatibleModel, tokens: TokenUsage) {
  return (
    (model.input * tokens.input +
      model.output * tokens.output +
      (model.cacheRead ?? model.input) * tokens.cacheRead +
      (model.cacheWrite ?? model.input) * tokens.cacheWrite) /
    1_000_000
  );
}
