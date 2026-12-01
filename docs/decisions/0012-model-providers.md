# 0012: Model providers are adapters behind one loop

The runner picks an adapter from the provider and model saved on each run. Anthropic uses the Messages SDK. OpenAI and
OpenRouter use Chat Completions against fixed endpoints. All adapters share one loop, so tool validation, the permission
registry, cancellation and cumulative budget checks behave identically.

Which non-Anthropic models exist is configuration: JSON catalogs (`NANOGENT_OPENAI_MODELS`,
`NANOGENT_OPENROUTER_MODELS`) with token rates. The web app validates the provider and model pair against its catalog, and
the runner checks the same catalog again before calling a provider. OpenAI cost is computed from the configured rates;
OpenRouter reports the cost of each request, and requests carry routing price ceilings and disallow data collection.

Provider keys exist only on the runner and are on the redaction list. Endpoints are constants, so there is no
user-supplied URL to abuse.

A provider is not turned on for users until its models have passed a paid eval on the harness (see
[evals/README.md](../../evals/README.md)). At the time of writing only Anthropic models are enabled.

Consequences: adding a provider means an adapter, a pricing rule and an eval, not changes to the loop. Models without
reliable function calling are not supported.
