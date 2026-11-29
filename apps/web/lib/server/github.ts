import "server-only";
import { z } from "zod";
import { branchName, commitSha, githubId, repositoryPath } from "../projects";
import { HttpError } from "./guard";

const id = z.int().positive().transform(String).pipe(githubId);
const login = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,99}$/);
const fullName = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,99}\/[A-Za-z0-9_.-]{1,100}$/)
  .refine((name) => !/\/(?:\.|\.\.)$/.test(name));
const repository = z.object({
  id,
  full_name: fullName,
  private: z.boolean(),
  default_branch: z.string().min(1).max(255),
});
const installation = z.object({ id, account: z.object({ login }) });
const branch = z.object({ name: branchName, commit: z.object({ sha: commitSha }) });
const gitObject = z.object({ sha: commitSha });
const pullRequest = z.object({
  number: z.int().positive().max(2147483647),
  state: z.enum(["open", "closed"]),
  head: z.object({ ref: branchName, sha: commitSha, repo: z.object({ id }).nullable() }),
  base: z.object({ ref: branchName, repo: z.object({ id }) }),
});
export type GitHubPullRequest = z.infer<typeof pullRequest>;

const gitRef = z.object({ ref: z.string(), object: gitObject });
const gitTree = z.object({
  truncated: z.boolean(),
  tree: z
    .array(z.object({ path: z.string(), mode: z.string(), type: z.string(), sha: commitSha }))
    .max(100000),
});
export type GitTreeEdit = {
  path: string;
  mode: "100644" | "100755";
  type: "blob";
} & ({ content: string } | { sha: string | null });
const entry = z.object({
  name: z.string().max(255),
  path: repositoryPath,
  type: z.string().max(20),
});
const file = entry.extend({
  size: z.int().nonnegative(),
  encoding: z.string(),
  content: z.string().max(2_000_000),
});
export type GitHubRepository = z.infer<typeof repository>;

async function boundedJson(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new HttpError(502, "GitHub returned an empty response.");
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > 4 * 1024 * 1024) {
      await reader.cancel();
      throw new HttpError(502, "GitHub response is too large to load.");
    }
    chunks.push(value);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(502, "GitHub returned an invalid response.");
  }
}

export function github(access: string, fetcher: typeof fetch = fetch) {
  const deadline = AbortSignal.timeout(15_000);
  async function get<T>(
    path: string,
    schema: z.ZodType<T>,
    params: Record<string, string> = {},
    write?: { method: "POST" | "PATCH"; body: object; permission?: string },
  ) {
    const url = new URL(`https://api.github.com${path}`);
    url.search = new URLSearchParams(params).toString();
    let response: Response;
    try {
      response = await fetcher(url, {
        headers: {
          Authorization: `Bearer ${access}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2026-03-10",
          ...(write && { "Content-Type": "application/json" }),
        },
        ...(write && { method: write.method, body: JSON.stringify(write.body) }),
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.any([deadline, AbortSignal.timeout(8000)]),
      });
    } catch {
      throw new HttpError(502, "Could not reach GitHub. Try again.");
    }
    if (response.status === 401) throw new HttpError(401, "Reconnect GitHub to continue.");
    if (
      response.status === 429 ||
      (response.headers.get("x-ratelimit-remaining") === "0" && !response.ok)
    )
      throw new HttpError(429, "GitHub rate limit reached. Try again later.");
    if (write && (response.status === 403 || response.status === 404))
      throw new HttpError(
        403,
        `GitHub rejected the write. Check ${write.permission ?? "Contents"} write access and repository rules.`,
      );
    if (write && (response.status === 409 || response.status === 422))
      throw new HttpError(
        409,
        "GitHub rejected the update. Check the work-branch head and repository rules.",
      );
    if (response.status === 403 || response.status === 404)
      throw new HttpError(404, "GitHub repository or path is unavailable.");
    if (response.status === 409)
      throw new HttpError(409, "This GitHub repository has no commits yet.");
    if (!response.ok) throw new HttpError(502, "GitHub could not complete the request.");
    const data = schema.safeParse(await boundedJson(response));
    if (!data.success) throw new HttpError(502, "GitHub returned an unexpected response.");
    return { data: data.data, next: response.headers.get("link")?.includes('rel="next"') ?? false };
  }

  function repos(installationId: string, page: number) {
    return get(
      `/user/installations/${githubId.parse(installationId)}/repositories`,
      z.object({ repositories: z.array(repository).max(100) }),
      { page: String(page), per_page: "100" },
    );
  }

  function repoPath(name: string) {
    return `/repos/${fullName.parse(name).split("/").map(encodeURIComponent).join("/")}`;
  }

  return {
    async commitAuthor() {
      const { data } = await get("/user", z.object({ id, login }));
      return { name: data.login, email: `${data.id}+${data.login}@users.noreply.github.com` };
    },
    async gitCommit(name: string, sha: string) {
      const { data } = await get(
        `${repoPath(name)}/git/commits/${commitSha.parse(sha)}`,
        z.object({ tree: gitObject }),
      );
      return data.tree.sha;
    },
    async gitTree(name: string, sha: string) {
      const { data } = await get(`${repoPath(name)}/git/trees/${commitSha.parse(sha)}`, gitTree, {
        recursive: "1",
      });
      if (data.truncated)
        throw new HttpError(422, "GitHub returned an incomplete tree for this commit.");
      return data.tree;
    },
    async createTree(name: string, base: string, tree: GitTreeEdit[]) {
      const { data } = await get(
        `${repoPath(name)}/git/trees`,
        gitObject,
        {},
        { method: "POST", body: { base_tree: base, tree } },
      );
      return data.sha;
    },
    async createCommit(
      name: string,
      parent: string | [string, string],
      tree: string,
      message: string,
      author: { name: string; email: string; date: string },
    ) {
      const { data } = await get(
        `${repoPath(name)}/git/commits`,
        gitObject,
        {},
        {
          method: "POST",
          body: {
            message,
            tree,
            parents: typeof parent === "string" ? [parent] : parent,
            author,
            committer: author,
          },
        },
      );
      return data.sha;
    },
    async workHead(name: string, branch: string) {
      const path = branchName.parse(branch).split("/").map(encodeURIComponent).join("/");
      try {
        const { data } = await get(`${repoPath(name)}/git/ref/heads/${path}`, gitRef);
        if (data.ref !== `refs/heads/${branch}`)
          throw new HttpError(502, "GitHub returned a different ref.");
        return data.object.sha;
      } catch (error) {
        if (error instanceof HttpError && error.status === 404) return null;
        throw error;
      }
    },
    async publishRef(name: string, branch: string, sha: string, exists: boolean) {
      const path = branchName.parse(branch).split("/").map(encodeURIComponent).join("/");
      const ref = `refs/heads/${branch}`;
      const { data } = await get(
        exists ? `${repoPath(name)}/git/refs/heads/${path}` : `${repoPath(name)}/git/refs`,
        gitRef,
        {},
        exists
          ? { method: "PATCH", body: { sha, force: false } }
          : { method: "POST", body: { ref, sha } },
      );
      if (data.ref !== ref || data.object.sha !== sha)
        throw new HttpError(502, "GitHub did not confirm the requested ref.");
    },
    async openPullRequests(name: string, head: string, base: string) {
      const [owner] = fullName.parse(name).split("/");
      const { data } = await get(`${repoPath(name)}/pulls`, z.array(pullRequest).max(30), {
        state: "open",
        head: `${owner}:${branchName.parse(head)}`,
        base: branchName.parse(base),
        per_page: "30",
      });
      return data;
    },
    async createPullRequest(
      name: string,
      head: string,
      base: string,
      fields: { title: string; body: string; draft: boolean },
    ) {
      const { data } = await get(
        `${repoPath(name)}/pulls`,
        pullRequest,
        {},
        {
          method: "POST",
          permission: "Pull requests",
          body: { ...fields, head: branchName.parse(head), base: branchName.parse(base) },
        },
      );
      return data;
    },
    async viewer() {
      return (await get("/user", z.object({ login }))).data;
    },
    async installations() {
      const choices: z.infer<typeof installation>[] = [];
      for (let page = 1; page <= 10; page++) {
        const { data, next } = await get(
          "/user/installations",
          z.object({ installations: z.array(installation).max(100) }),
          { page: String(page), per_page: "100" },
        );
        choices.push(...data.installations);
        if (!next) return choices;
      }
      throw new HttpError(422, "Too many GitHub installations to load.");
    },
    repos,
    async authorizedRepos(installationId: string, selected: readonly string[]) {
      const found = new Map<string, GitHubRepository>();
      const needed = new Set(selected);
      for (let page = 1; page <= 30; page++) {
        const { data, next } = await repos(installationId, page);
        for (const repo of data.repositories) if (needed.has(repo.id)) found.set(repo.id, repo);
        if (found.size === needed.size) return selected.map((id) => repositoryView(found.get(id)));
        if (!next) throw new HttpError(404, "One or more repositories are no longer accessible.");
      }
      throw new HttpError(422, "Could not verify access to the selected repositories.");
    },
    async head(name: string, branch: string) {
      const { data } = await get(
        `${repoPath(name)}/commits`,
        z.array(z.object({ sha: commitSha })).max(1),
        { sha: branch, per_page: "1" },
      );
      if (!data[0]) throw new HttpError(409, "This GitHub repository has no commits yet.");
      return data[0].sha;
    },
    async branches(name: string, page: number) {
      const { data, next } = await get(`${repoPath(name)}/branches`, z.array(branch).max(100), {
        page: String(page),
        per_page: "100",
      });
      return { branches: data.map((item) => item.name), next };
    },
    async branchHead(name: string, selected: string) {
      const path = encodeURIComponent(branchName.parse(selected));
      const { data } = await get(`${repoPath(name)}/branches/${path}`, branch);
      if (data.name !== selected) throw new HttpError(404, "GitHub branch is unavailable.");
      return data.commit.sha;
    },
    async isAhead(name: string, base: string, target: string) {
      const { data } = await get(
        `${repoPath(name)}/compare/${commitSha.parse(base)}...${commitSha.parse(target)}`,
        z.object({ status: z.enum(["ahead", "behind", "diverged", "identical"]) }),
        { per_page: "1" },
      );
      return data.status === "ahead";
    },
    async content(name: string, sha: string, path: string) {
      const suffix = repositoryPath.parse(path).split("/").map(encodeURIComponent).join("/");
      const { data } = await get(
        `${repoPath(name)}/contents${suffix ? `/${suffix}` : ""}`,
        z.union([z.array(entry).max(1000), file, entry]),
        { ref: commitSha.parse(sha) },
      );
      if (Array.isArray(data)) return { entries: data, text: null };
      if (
        data.type !== "file" ||
        !("content" in data) ||
        data.size > 128 * 1024 ||
        data.encoding !== "base64"
      )
        return { entries: null, text: null };
      try {
        const bytes = Buffer.from(data.content, "base64");
        if (bytes.length !== data.size || bytes.includes(0)) return { entries: null, text: null };
        return { entries: null, text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
      } catch {
        return { entries: null, text: null };
      }
    },
  };
}

function repositoryView(repo: GitHubRepository | undefined) {
  if (!repo) throw new HttpError(404, "GitHub repository is unavailable.");
  return repo;
}
