import { expect, test } from "@playwright/test";

test("imports projects, pins branches and starts independent runs from their saved commits", async ({
  page,
  context,
}) => {
  await page.goto("/projects");
  await expect(page).toHaveURL(/\/sign-in$/);
  await context.addCookies([
    { name: "nanogent-test-session", value: "github", domain: "127.0.0.1", path: "/" },
  ]);
  await page.goto("/projects");
  await expect(page.getByRole("main").getByText("Connected as")).toContainText("example");
  await page.getByRole("checkbox", { name: /example\/calc/ }).check();
  await page.getByRole("checkbox", { name: /example\/notes/ }).check();
  await page.getByRole("button", { name: "Import 2 projects" }).click();
  await expect(page.getByText("2 projects imported.")).toBeVisible();
  const projects = page.getByRole("navigation", { name: "Projects", exact: true });
  await expect(projects.getByRole("link", { name: "example/notes" })).toBeVisible();
  await projects.getByRole("link", { name: "example/calc" }).click();
  await expect(page.getByText("main · 01234567")).toBeVisible();
  await page.getByRole("link", { name: "README.md", exact: true }).click();
  await expect(page.getByRole("region", { name: "File contents" })).toContainText("pinned commit");
  await page.reload();
  await expect(page.getByRole("region", { name: "File contents" })).toContainText("pinned commit");
  const project = new URL(page.url()).pathname;
  const privateRun = await context.request.post("/api/runs", {
    data: { projectId: project.split("/").at(-1), task: "Inspect private files", maxCostUsd: 0.01 },
  });
  expect(privateRun.status()).toBe(403);
  await projects.getByRole("link", { name: "example/notes" }).click();
  await expect(page.getByRole("heading", { name: "example/notes", exact: true })).toBeVisible();
  const publicProject = new URL(page.url()).pathname;
  const publicProjectId = publicProject.split("/").at(-1);
  const newRunPath = `/runs/new?project=${publicProjectId}`;
  const original = { branch: "main", commitSha: "0123456789abcdef0123456789abcdef01234567" };
  const feature = { branch: "feature/docs", commitSha: "123456789abcdef0123456789abcdef012345678" };
  const runIds = [];
  const tasks = ["Plan the documentation", "Review the code"];
  for (const [index, task] of tasks.entries()) {
    if (index === 1) {
      await page.getByRole("button", { name: "Change branch" }).click();
      await page.getByRole("button", { name: "Load more branches" }).click();
      await page.getByLabel("Project branch").selectOption(feature.branch);
      await page.getByRole("button", { name: "Pin branch" }).click();
      await expect(
        page.getByText("feature/docs · 12345678").filter({ visible: true }),
      ).toBeVisible();
      await page.reload();
      await expect(page.getByRole("link", { name: "GUIDE.md" })).toBeVisible();
      const stale = await context.request.patch(`/api${publicProject}/branches`, {
        data: { branch: feature.branch, expected: original },
      });
      expect(stale.status()).toBe(409);
    }
    await page.getByRole("main").getByRole("link", { name: "New task", exact: true }).click();
    await expect(page).toHaveURL(newRunPath, { timeout: 15_000 });
    await expect(page.locator(".workspace")).toHaveAttribute("data-ready", "true");
    await expect(
      page.getByRole("button", { name: "Repository source: example/notes" }),
    ).toBeVisible();
    await expect(page.getByLabel("Public repository URL")).toHaveCount(0);
    if (index === 1) {
      await page.getByRole("button", { name: "Model: Haiku 5.5" }).click();
      await page
        .getByRole("dialog", { name: "Model", exact: true })
        .getByRole("option", { name: /Gemini 4 Hydrogen/ })
        .click();
    }
    await page.getByLabel("Task", { exact: true }).fill(task);
    const [response] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().endsWith("/api/runs") && response.request().method() === "POST",
      ),
      page.getByRole("button", { name: "Start task" }).click({ timeout: 10_000 }),
    ]);
    expect(response.status()).toBe(202);
    const { id } = await response.json();
    runIds.push(id);
    await expect(page).toHaveURL(new RegExp(`/runs/${id}$`));
    const detail = await context.request.get(`/api/runs/${id}`);
    expect(await detail.json()).toMatchObject({
      run: {
        projectId: publicProjectId,
        spec: {
          ...(index === 1
            ? { provider: "openrouter", model: "google/gemini-4-hydrogen" }
            : { provider: "anthropic", model: "claude-haiku-5-5" }),
          task,
          repo: {
            url: "https://github.com/example/notes",
            ref: index === 0 ? original.commitSha : feature.commitSha,
          },
        },
      },
    });
    await page.goto(publicProject);
  }
  expect(new Set(runIds).size).toBe(2);
  const firstRun = await context.request.get(`/api/runs/${runIds[0]}`);
  expect(await firstRun.json()).toMatchObject({
    run: { spec: { repo: { ref: original.commitSha } } },
  });
  const sessions = page.getByRole("region", { name: "Project sessions" });
  for (const task of tasks)
    await expect(sessions.getByRole("link", { name: new RegExp(task) })).toBeVisible();
  const newRun = page.getByRole("link", { name: "New task", exact: true }).first();
  await expect(newRun).toHaveAttribute("href", newRunPath);
  await newRun.click();
  await expect(page).toHaveURL(newRunPath, { timeout: 15_000 });
  await page.getByRole("button", { name: "Repository source: example/notes" }).click();
  await page
    .getByRole("dialog", { name: "Repository source" })
    .getByRole("option", { name: "Paste a public repository URL" })
    .click();
  await expect(page.getByLabel("Public repository URL")).toBeVisible();
  await context.addCookies([
    { name: "nanogent-test-session", value: "empty", domain: "127.0.0.1", path: "/" },
  ]);
  const foreignRun = await context.request.post("/api/runs", {
    data: { projectId: publicProjectId, task: "Review another user's project", maxCostUsd: 0.01 },
  });
  expect(foreignRun.status()).toBe(404);
  const foreignBranches = await context.request.get(`/api${publicProject}/branches`);
  expect(foreignBranches.status()).toBe(404);
  await page.goto(project);
  await expect(page.getByRole("heading", { name: "Project not found" })).toBeVisible();
  await expect(page.getByRole("link", { name: "README.md", exact: true })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "File contents" })).toHaveCount(0);
  await page.goto("/projects");
  await expect(page.getByRole("button", { name: "Connect GitHub" })).toBeVisible();
});

test("reopens named sessions and sends follow-ups with their own history and pin", async ({
  page,
  context,
}) => {
  test.setTimeout(240_000);
  async function openWorkspace(path: string) {
    await page.goto(path);
    await expect(page.locator(".workspace")).toHaveAttribute("data-ready", "true");
  }

  async function reloadWorkspace() {
    await page.reload();
    await expect(page.locator(".workspace")).toHaveAttribute("data-ready", "true");
  }

  await context.addCookies([
    { name: "nanogent-test-session", value: "github-sessions", domain: "127.0.0.1", path: "/" },
  ]);
  await openWorkspace("/projects");
  await page.getByRole("checkbox", { name: /example\/notes/ }).check();
  await page.getByRole("button", { name: "Import 1 project", exact: true }).click();
  const projects = page.getByRole("navigation", { name: "Projects", exact: true });
  await projects.getByRole("link", { name: "example/notes" }).click();
  await expect(page.getByRole("heading", { name: "example/notes" })).toBeVisible();
  const projectPath = new URL(page.url()).pathname;
  const projectId = projectPath.split("/").at(-1);
  const pin = { branch: "main", commitSha: "0123456789abcdef0123456789abcdef01234567" };
  const editors = page.getByRole("navigation", { name: "Open editors" });

  async function createSession(name: string) {
    await page.getByRole("button", { name: "New session", exact: true }).click();
    await page.getByLabel("Session name").fill(name);
    const [response] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().endsWith(`/api${projectPath}/sessions`) &&
          response.request().method() === "POST",
      ),
      page.getByRole("button", { name: "Create session", exact: true }).click(),
    ]);
    expect(response.status()).toBe(201);
    const { id } = await response.json();
    const sessionPath = `${projectPath}/sessions/${id}`;
    await expect(page).toHaveURL(sessionPath, { timeout: 30_000 });
    await expect(page.getByRole("heading", { name })).toBeVisible();
    await expect(editors.getByRole("link", { name, exact: true })).toBeVisible();
    return sessionPath;
  }

  async function submit(task: string) {
    await page.getByLabel("Task", { exact: true }).fill(task);
    const [response] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().endsWith("/api/runs") && response.request().method() === "POST",
      ),
      page.getByRole("button", { name: "Start task" }).click({ timeout: 10_000 }),
    ]);
    expect(response.status()).toBe(202);
    const { id } = await response.json();
    await expect(page).toHaveURL(new RegExp(`/runs/${id}$`));
    return id;
  }

  const first = await createSession("Documentation");
  await page
    .getByRole("navigation", { name: "Session views" })
    .getByRole("link", { name: "Files" })
    .click();
  await page.getByRole("link", { name: "README.md", exact: true }).click();
  const text = "# Draft documentation\nSave this across reloads.\n";
  const editor = page.getByRole("textbox", { name: "README.md", exact: true });
  const saveDraft = page.getByRole("button", { name: "Save draft", exact: true });
  await expect(async () => {
    await editor.fill(text);
    await expect(saveDraft).toBeEnabled({ timeout: 1000 });
  }).toPass({ timeout: 15000 });
  await saveDraft.click();
  await expect(page.getByText("Saved draft version 1.")).toBeVisible();
  await reloadWorkspace();
  await expect(page.getByRole("textbox", { name: "README.md", exact: true })).toHaveValue(text);
  const staleDraft = await context.request.put(`/api${first}/draft`, {
    data: { path: "README.md", text: "Overwrite a newer version", version: 0 },
  });
  expect(staleDraft.status()).toBe(409);
  await page.getByRole("link", { name: "Start session", exact: true }).click();
  await expect(page.getByRole("heading", { name: "New task", exact: true })).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByRole("button", { name: /^Repository source:/ })).toHaveCount(0);
  const firstRunId = await submit("Review the existing documentation");
  await expect(page.locator(".run-header").getByText("Verified", { exact: true })).toBeVisible({
    timeout: 15_000,
  });
  const firstRun = await context.request.get(`/api/runs/${firstRunId}`);
  expect(await firstRun.json()).toMatchObject({
    run: { sessionId: first.split("/").at(-1), draftVersion: 1, draftChanged: false },
  });
  await page.getByRole("button", { name: "Apply to draft", exact: true }).click();
  await expect(page.getByText("Applied to draft version 2.")).toBeVisible();
  const repeated = await context.request.post(`/api/runs/${firstRunId}/apply`);
  expect(repeated.status()).toBe(409);
  const editedDraft = "# Draft documentation\nMy own changes.\n";
  const mergedDraft = "# Draft documentation\nMy own changes.\nReady to review.\n";
  const reedited = await context.request.put(`/api${first}/draft`, {
    data: { path: "README.md", text: editedDraft, version: 2 },
  });
  expect(reedited.status()).toBe(200);
  await Promise.all([
    page.waitForResponse(
      (response) => new URL(response.url()).pathname === `/api/runs/${firstRunId}/events`,
    ),
    page.reload(),
  ]);
  await expect(
    page.getByText(/The session draft has changed since this task started/),
  ).toBeVisible();
  const resolutionPath = `/api/runs/${firstRunId}/apply`;
  await page.getByRole("button", { name: "Review conflict", exact: true }).click();
  const review = page.getByRole("dialog", { name: "Review draft conflict" });
  await expect(review.getByText(/My own changes/)).toBeVisible();
  await expect(review.getByText(/Ready to review/)).toBeVisible();
  const staleResolution = await context.request.patch(resolutionPath, {
    data: { version: 2, files: [{ path: "README.md", choice: "run" }] },
  });
  expect(staleResolution.status()).toBe(409);
  await review.getByRole("combobox", { name: "Resolution", exact: true }).selectOption("edit");
  await review.getByRole("textbox", { name: "Merged text", exact: true }).fill(mergedDraft);
  await review.getByRole("button", { name: "Save resolution", exact: true }).click();
  await expect(page.getByText("Applied to draft version 4.")).toBeVisible();
  await page.getByRole("link", { name: "Open session files", exact: true }).click();
  await page.getByRole("link", { name: /README\.md/ }).click();
  await expect(page.getByRole("textbox", { name: "README.md", exact: true })).toHaveValue(
    mergedDraft,
  );

  const moved = await context.request.patch(`/api${projectPath}/branches`, {
    data: { branch: "feature/docs", expected: pin },
  });
  expect(moved.status()).toBe(200);
  await openWorkspace(projectPath);
  const second = await createSession("Release notes");
  await expect(page.getByText("No tasks yet.")).toBeVisible();
  await expect(page.getByText("feature/docs · 12345678").filter({ visible: true })).toBeVisible();
  await editors.getByRole("link", { name: "Documentation", exact: true }).click();
  await expect(page).toHaveURL(first, { timeout: 15_000 });
  await reloadWorkspace();
  const conversation = page.getByRole("list", { name: "Session conversation" });
  await expect(conversation).toContainText("Review the existing documentation");
  await expect(conversation).toContainText("Fixed the addition function.");
  await expect(editors.getByRole("link", { name: "Release notes", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Continue session", exact: true }).click();
  await expect(page.locator(".workspace")).toHaveAttribute("data-ready", "true");
  await page.getByRole("button", { name: "Model: Haiku 5.5" }).click();
  await page
    .getByRole("dialog", { name: "Model", exact: true })
    .getByRole("option", { name: /Gemini 4 Hydrogen/ })
    .click();
  const followUpId = await submit("Summarize the earlier review");
  const followUp = await context.request.get(`/api/runs/${followUpId}`);
  expect(await followUp.json()).toMatchObject({
    run: {
      sessionId: first.split("/").at(-1),
      draftVersion: 4,
      spec: {
        repo: { ref: pin.commitSha },
        provider: "openrouter",
        model: "google/gemini-4-hydrogen",
        conversation: [
          { task: "Review the existing documentation", answer: "Fixed the addition function." },
        ],
      },
    },
  });

  const otherTask = {
    projectId,
    sessionId: second.split("/").at(-1),
    task: "Draft notes",
    maxCostUsd: 0.01,
  };
  const otherRun = await context.request.post("/api/runs", { data: otherTask });
  expect(otherRun.status()).toBe(202);
  const { id: otherRunId } = await otherRun.json();
  const otherDetail = await context.request.get(`/api/runs/${otherRunId}`);
  expect((await otherDetail.json()).run.spec).not.toHaveProperty("conversation");
  const duplicate = await context.request.post("/api/runs", { data: otherTask });
  expect(duplicate.status()).toBe(409);
  await openWorkspace(`/runs/${otherRunId}`);
  await expect(page.locator(".run-header").getByText("Verified", { exact: true })).toBeVisible({
    timeout: 15_000,
  });
  await page.getByRole("button", { name: "Apply to draft", exact: true }).click();
  await expect(page.getByText("Applied to draft version 1.")).toBeVisible();
  await openWorkspace(`${second}?file=`);
  await expect(page.getByRole("link", { name: /GUIDE\.md.*Deleted/ })).toBeVisible();
  await page.getByRole("link", { name: /release-notes\.md/ }).click();
  await expect(page.getByRole("textbox", { name: "release-notes.md", exact: true })).toHaveValue(
    "# Guide\n",
  );

  const filesPath = `${first}?file=`;
  await openWorkspace(filesPath);
  await page.getByRole("button", { name: "New file", exact: true }).click();
  await page.getByLabel("Filename", { exact: true }).fill("notes.txt");
  await page.getByRole("button", { name: "Create file", exact: true }).click();
  const notes = page.getByRole("textbox", { name: "notes.txt", exact: true });
  await notes.fill("Keep this draft text.\n");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.getByText("Saved draft version 6.")).toBeVisible();
  await page.getByRole("button", { name: "Rename", exact: true }).click();
  await page.getByLabel("Filename", { exact: true }).fill("guide.txt");
  await page.getByRole("button", { name: "Save name", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "guide.txt", exact: true })).toHaveValue(
    "Keep this draft text.\n",
  );
  await openWorkspace(filesPath);
  await expect(page.getByRole("link", { name: /guide\.txt/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /notes\.txt/ })).toHaveCount(0);
  await page.getByRole("link", { name: /README\.md/ }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await page.getByRole("button", { name: "Confirm delete", exact: true }).click();
  await expect(page.getByRole("link", { name: /README\.md.*Deleted/ })).toBeVisible();
  await page.getByRole("link", { name: /README\.md.*Deleted/ }).click();
  await page.getByRole("button", { name: "Restore", exact: true }).click();
  await page.getByRole("button", { name: "Confirm restore", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "README.md", exact: true })).toHaveValue(
    /pinned commit/,
  );
  const local = "# Keep my draft during pull\n";
  await page.getByRole("textbox", { name: "README.md", exact: true }).fill(local);
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.getByText(/Saved draft version/)).toBeVisible();
  await page
    .getByRole("navigation", { name: "Session views" })
    .getByRole("link", { name: "Source Control", exact: true })
    .click();
  await page.getByRole("button", { name: "Review pull", exact: true }).click();
  const pull = page.getByRole("dialog", { name: "Review GitHub pull" });
  await expect(pull.getByText(/GitHub update/)).toBeVisible();
  await expect(pull.getByText(/Keep my draft during pull/)).toBeVisible();
  const outdatedPull = await context.request.post(`/api${first}/pull`, {
    data: { version: 0, from: pin.commitSha, to: "3".repeat(40), files: [] },
  });
  expect(outdatedPull.status()).toBe(409);
  await pull.getByRole("combobox", { name: "Resolution", exact: true }).selectOption("keep");
  await pull.getByRole("button", { name: "Pull changes", exact: true }).click();
  await expect(page.getByText(/Pulled GitHub changes into draft version/)).toBeVisible();
  await expect(page.getByText("main · 33333333").filter({ visible: true })).toBeVisible();
  await openWorkspace(filesPath);
  await expect(page.getByRole("link", { name: "UPSTREAM.md", exact: true })).toBeVisible();
  await page.getByRole("link", { name: /README\.md/ }).click();
  await expect(page.getByRole("textbox", { name: "README.md", exact: true })).toHaveValue(local);
  const oldReview = await context.request.get(resolutionPath);
  expect(oldReview.status()).toBe(200);
  expect(await oldReview.json()).toMatchObject({
    files: [{ path: "README.md", current: local, status: "conflict" }],
  });
  const commitEndpoint = `/api${first}/commits`;
  await page
    .getByRole("navigation", { name: "Session views" })
    .getByRole("link", { name: "Source Control", exact: true })
    .click();
  await page.getByRole("button", { name: "Review commit", exact: true }).click();
  const commitReview = page.getByRole("dialog", { name: "Review commit" });
  const reviewedFile = commitReview.getByRole("group", { name: "README.md", exact: true });
  await reviewedFile.getByText("View diff", { exact: true }).click();
  await expect(reviewedFile.getByText(/\+# Keep my draft during pull/)).toBeVisible();
  await reviewedFile.getByRole("checkbox").check();
  const staleCommit = await context.request.post(commitEndpoint, {
    data: { base: pin.commitSha, version: 0, paths: ["README.md"], message: "Stale commit" },
  });
  expect(staleCommit.status()).toBe(409);
  await commitReview
    .getByRole("textbox", { name: "Commit message", exact: true })
    .fill("Keep documentation updates");
  await commitReview.getByRole("button", { name: "Prepare commit", exact: true }).click();
  const prepared = page.getByRole("region", { name: "Prepared commits" });
  await expect(prepared.getByText("Keep documentation updates")).toBeVisible({ timeout: 15_000 });
  await reloadWorkspace();
  await expect(prepared.getByText(/33333333.*1 file/)).toBeVisible();
  await prepared.getByRole("button", { name: "Push", exact: true }).click();
  const push = page.getByRole("dialog", { name: "Push prepared commit" });
  await expect(push.getByText(/Publish 1 file to example\/notes/)).toBeVisible();
  await push.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(prepared.getByRole("link", { name: /View on GitHub/ })).toHaveCount(0);
  await prepared.getByRole("button", { name: "Push", exact: true }).click();
  await push.getByRole("button", { name: "Push to GitHub", exact: true }).click();
  await expect(prepared.getByRole("link", { name: /View on GitHub/ })).toHaveAttribute(
    "href",
    `https://github.com/example/notes/commit/${"7".repeat(40)}`,
  );

  const pullEndpoint = `/api${first}/pull-request`;
  const reviewPullRequest = page.getByRole("button", { name: "Review pull request", exact: true });
  const prReview = page.getByRole("dialog", { name: "Review pull request" });
  const title = prReview.getByRole("textbox", { name: "Title", exact: true });
  const prLink = page.getByRole("link", { name: "View pull request #42", exact: true });
  await reviewPullRequest.click();
  await expect(title).toHaveValue("Keep documentation updates");
  await expect(prReview.getByText(/main · 33333333/)).toBeVisible();
  await prReview.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(prLink).toHaveCount(0);
  const approval = {
    headSha: "7".repeat(40),
    baseSha: "3".repeat(40),
    title: "Update documentation",
    body: "Reviewed README changes.",
    draft: true,
  };
  expect(
    (
      await context.request.post(pullEndpoint, {
        data: { ...approval, baseSha: "1".repeat(40) },
      })
    ).status(),
  ).toBe(409);
  await reviewPullRequest.click();
  await title.fill(approval.title);
  await prReview.getByRole("textbox", { name: "Description (optional)" }).fill(approval.body);
  await prReview.getByRole("checkbox", { name: "Create as draft" }).check();
  const [created] = await Promise.all([
    page.waitForResponse(
      (response) => response.url().endsWith(pullEndpoint) && response.request().method() === "POST",
    ),
    prReview.getByRole("button", { name: "Create pull request", exact: true }).click(),
  ]);
  expect(created.status()).toBe(201);
  expect(created.request().postDataJSON()).toEqual(approval);
  await expect(prLink).toHaveAttribute("href", "https://github.com/example/notes/pull/42");
  await reloadWorkspace();
  await expect(prLink).toBeVisible();
  const newBase = "8".repeat(40);
  const retry = await context.request.post(pullEndpoint, {
    data: { ...approval, baseSha: newBase },
  });
  expect(retry.status()).toBe(200);
  expect(await retry.json()).toEqual({ number: 42, reused: true });

  const workEndpoint = `/api${first}/work-branch`;
  const openWork = page.getByRole("button", { name: "Review work branch update", exact: true });
  const workReview = page.getByRole("dialog", { name: "Review work branch update" });
  const published = page.getByRole("region", { name: "Published work branch" });
  await openWork.click();
  await expect(workReview.getByText("main · 33333333 → 88888888")).toBeVisible();
  await expect(workReview.getByText("# Next GitHub update")).toBeVisible();
  await expect(workReview.getByText("# Keep my draft during pull")).toBeVisible();
  const merge = workReview.getByRole("button", { name: "Merge and push", exact: true });
  await expect(merge).toBeDisabled();
  await workReview.getByRole("button", { name: "Close review" }).click();
  await expect(published.getByRole("link", { name: "Published head · 77777777" })).toBeVisible();
  const missingChoices = await context.request.post(workEndpoint, {
    data: { from: approval.baseSha, head: approval.headSha, to: newBase, files: [] },
  });
  expect(missingChoices.status()).toBe(400);
  await openWork.click();
  await workReview.getByRole("combobox", { name: "Resolution", exact: true }).selectOption("edit");
  await workReview
    .getByRole("textbox", { name: "Merged text", exact: true })
    .fill("# Merged work and base\n");
  await merge.click();
  await expect(published.getByRole("link", { name: "Published head · 99999999" })).toHaveAttribute(
    "href",
    `https://github.com/example/notes/commit/${"9".repeat(40)}`,
  );
  await reloadWorkspace();
  await expect(prLink).toBeVisible();
  await openWork.click();
  await expect(workReview.getByText("The work branch already includes this base.")).toBeVisible();
  await workReview.getByRole("button", { name: "Close review" }).click();
  await expect(
    page.getByText("main · 33333333", { exact: true }).filter({ visible: true }),
  ).toBeVisible();

  await context.addCookies([
    { name: "nanogent-test-session", value: "empty", domain: "127.0.0.1", path: "/" },
  ]);
  const foreign = await context.request.post("/api/runs", { data: otherTask });
  expect(foreign.status()).toBe(404);
  expect((await context.request.post(`/api/runs/${firstRunId}/apply`)).status()).toBe(404);
  expect((await context.request.get(resolutionPath)).status()).toBe(404);
  expect((await context.request.get(`/api${first}/pull`)).status()).toBe(404);
  expect((await context.request.get(commitEndpoint)).status()).toBe(404);
  expect((await context.request.get(workEndpoint)).status()).toBe(404);
  expect((await context.request.post(pullEndpoint, { data: approval })).status()).toBe(404);
  const foreignDraft = await context.request.put(`/api${first}/draft`, {
    data: { path: "README.md", text: "Foreign edit", version: 2 },
  });
  expect(foreignDraft.status()).toBe(404);
  await openWorkspace("/");
  await expect(editors.getByRole("link", { name: "Documentation", exact: true })).toHaveCount(0);
});
