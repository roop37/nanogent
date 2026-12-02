import { z } from "zod";

export const savedTemplateIdSchema = z.templateLiteral(["saved-", z.uuid()]);

export const templateSchema = z.object({
  id: z.union([z.string().regex(/^[a-z]+(?:-[a-z]+)*$/), savedTemplateIdSchema]),
  title: z.string().min(1).max(80),
  description: z.string().min(1).max(160),
  prompt: z.string().min(1).max(12000),
  verifyCommand: z.string().min(1).max(2000).optional(),
  setupCommands: z.array(z.string().min(1).max(2000)).max(10).optional(),
  maxCostUsd: z.number().positive(),
  tags: z.array(z.string().min(1)).nonempty(),
});

export type TaskTemplate = z.infer<typeof templateSchema>;

export const templates: TaskTemplate[] = [
  {
    id: "fix-tests",
    title: "Fix failing tests",
    description: "Find the cause and make the smallest fix.",
    prompt:
      "Find a reproducible failure in the existing test suite and fix its cause with the smallest focused patch. Preserve existing assertions unless they contradict documented behavior. Run the affected tests before and after the change. Report the cause, what changed, and the verification results. If you cannot reproduce a failure, report what you checked without changing files.",
    verifyCommand: "npm test",
    maxCostUsd: 0.1,
    tags: ["Tests", "Fix"],
  },
  {
    id: "add-tests",
    title: "Add tests for a module",
    description: "Cover important behavior and edge cases.",
    prompt:
      "Use the module named in my task, or choose one small module with untested behavior. Follow the repository's existing test conventions. Cover the main behavior and one meaningful edge case without changing the public API. Run the focused tests and report the module, scenarios, and results.",
    verifyCommand: "npm test",
    maxCostUsd: 0.1,
    tags: ["Tests"],
  },
  {
    id: "refactor",
    title: "Refactor safely",
    description: "Simplify one area and preserve its behavior.",
    prompt:
      "Find one small area where duplicated logic or a long function makes maintenance harder. Keep the patch scoped and preserve public interfaces and behavior. Establish a baseline with the relevant tests, make the refactor, then rerun the tests. Report what was simplified and how it was checked.",
    verifyCommand: "npm test",
    maxCostUsd: 0.1,
    tags: ["Maintenance"],
  },
  {
    id: "explain",
    title: "Explain this codebase",
    description: "Map the entry points and follow a typical request.",
    prompt:
      "Read the repository without modifying files. Identify the main entry points, explain the responsibilities of the major modules, and trace one representative request or command. Cite relevant file paths and distinguish what you observed from what you inferred. Return a short written guide.",
    maxCostUsd: 0.06,
    tags: ["Research"],
  },
  {
    id: "upgrade-dependency",
    title: "Upgrade a dependency",
    description: "Update one package and check compatibility.",
    prompt:
      "Upgrade the dependency and target version specified in my task. If either is missing, recommend one compatible update with reasons and leave the files unchanged. Update the manifest and lockfile with the existing package manager, keep unrelated dependencies untouched, run the relevant tests, and report compatibility changes or blockers.",
    verifyCommand: "npm test",
    maxCostUsd: 0.12,
    tags: ["Dependencies"],
  },
  {
    id: "security-review",
    title: "Security review",
    description: "Review one surface and suggest fixes.",
    prompt:
      "Perform a read-only defensive review of one input, authentication, or data-handling boundary in this repository. Trace the relevant validation and access checks in the source. Return findings with file locations, practical mitigations, and limits of the review. Leave the code unchanged.",
    maxCostUsd: 0.1,
    tags: ["Review", "Security"],
  },
  {
    id: "write-docs",
    title: "Write documentation",
    description: "Clarify an existing workflow with checked examples.",
    prompt:
      "Choose one existing workflow that is missing a clear explanation, or use the workflow named in my task. Update the relevant documentation in the repository's style. Verify documented commands and options against the source and report what you checked. Keep application code unchanged.",
    maxCostUsd: 0.08,
    tags: ["Documentation"],
  },
];
