import "server-only";
import { github } from "./github";
import { type GitHubConfig, githubConfig } from "./github-auth";
import { HttpError } from "./guard";
import { withProjectStore } from "./project-store";
import { testMode } from "./settings";

export function projectConfig(): GitHubConfig | null {
  if (!testMode()) return githubConfig();
  return {
    slug: "nanogent-test",
    origin: "http://127.0.0.1:3199",
    clientId: "test",
    clientSecret: "test",
    key: Buffer.alloc(32),
  };
}

const demoSha = "0123456789abcdef0123456789abcdef01234567";
const docsSha = "123456789abcdef0123456789abcdef012345678";
const remoteSha = "3".repeat(40);
type FixturePullRequest = {
  number: number;
  state: "open";
  head: { ref: string; sha: string; repo: { id: number } };
  base: { ref: string; repo: { id: number } };
};
const fixtureState = globalThis as typeof globalThis & {
  nanogentFixtureRefs?: Map<string, string>;
  nanogentFixturePulls?: Map<string, FixturePullRequest>;
};
const docsBranch = "feature/docs";
const fixtureFetch: typeof fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  const path = url.pathname;
  if (path === "/user") return Response.json({ id: 7, login: "example" });
  if (path === `/repos/example/notes/git/commits/${remoteSha}`)
    return Response.json({ tree: { sha: "4".repeat(40) } });
  if (path === `/repos/example/notes/git/trees/${"4".repeat(40)}`)
    return Response.json({
      truncated: false,
      tree: [{ path: "README.md", mode: "100644", type: "blob", sha: "5".repeat(40) }],
    });
  if (path === "/repos/example/notes/git/trees" && init?.method === "POST")
    return Response.json({ sha: "6".repeat(40) }, { status: 201 });
  if (path === "/repos/example/notes/git/commits" && init?.method === "POST")
    return Response.json({ sha: "7".repeat(40) }, { status: 201 });
  if (path === "/repos/example/notes/git/refs" && init?.method === "POST") {
    const { ref, sha } = JSON.parse(String(init.body));
    fixtureState.nanogentFixtureRefs ??= new Map();
    if (fixtureState.nanogentFixtureRefs.has(ref)) return Response.json({}, { status: 422 });
    fixtureState.nanogentFixtureRefs.set(ref, sha);
    return Response.json({ ref, object: { sha } }, { status: 201 });
  }
  if (path.startsWith("/repos/example/notes/git/ref/heads/")) {
    const ref = path.replace("/repos/example/notes/git/ref/", "refs/");
    const sha = fixtureState.nanogentFixtureRefs?.get(ref);
    return sha ? Response.json({ ref, object: { sha } }) : Response.json({}, { status: 404 });
  }
  if (path === "/repos/example/notes/pulls") {
    fixtureState.nanogentFixturePulls ??= new Map();
    const pulls = fixtureState.nanogentFixturePulls;
    if (init?.method === "POST") {
      const { head, base } = JSON.parse(String(init.body));
      const key = `example:${head}:${base}`;
      const sha = fixtureState.nanogentFixtureRefs?.get(`refs/heads/${head}`);
      if (!sha || pulls.has(key)) return Response.json({}, { status: 422 });
      const repo = { id: 11 };
      const pull = {
        number: 42 + pulls.size,
        state: "open" as const,
        head: { ref: head, sha, repo },
        base: { ref: base, repo },
      };
      pulls.set(key, pull);
      return Response.json(pull, { status: 201 });
    }
    const pull = pulls.get(`${url.searchParams.get("head")}:${url.searchParams.get("base")}`);
    return Response.json(pull ? [pull] : []);
  }
  if (path === "/user/installations")
    return Response.json({ installations: [{ id: 7, account: { login: "example" } }] });
  if (path === "/user/installations/7/repositories")
    return Response.json({
      repositories: [
        { id: 10, full_name: "example/calc", private: true, default_branch: "main" },
        { id: 11, full_name: "example/notes", private: false, default_branch: "main" },
      ],
    });
  if (/^\/repos\/example\/(calc|notes)\/commits$/.test(path))
    return Response.json([{ sha: demoSha }]);
  if (path === "/repos/example/notes/branches")
    return url.searchParams.get("page") === "2"
      ? Response.json([{ name: docsBranch, commit: { sha: docsSha } }])
      : Response.json([{ name: "main", commit: { sha: demoSha } }], {
          headers: { Link: '<https://api.github.com>; rel="next"' },
        });
  if (path === `/repos/example/notes/branches/${encodeURIComponent(docsBranch)}`)
    return Response.json({ name: docsBranch, commit: { sha: docsSha } });
  if (path === "/repos/example/notes/branches/main")
    return Response.json({ name: "main", commit: { sha: remoteSha } });
  if (path === `/repos/example/notes/compare/${demoSha}...${remoteSha}`)
    return Response.json({ status: "ahead" });
  if (path === "/repos/example/notes/contents" && url.searchParams.get("ref") === remoteSha)
    return Response.json([
      { name: "README.md", path: "README.md", type: "file" },
      { name: "UPSTREAM.md", path: "UPSTREAM.md", type: "file" },
    ]);
  if (
    path === "/repos/example/notes/contents/README.md" &&
    url.searchParams.get("ref") === remoteSha
  ) {
    const text = Buffer.from("# GitHub update\n");
    return Response.json({
      name: "README.md",
      path: "README.md",
      type: "file",
      size: text.length,
      encoding: "base64",
      content: text.toString("base64"),
    });
  }
  if (path === "/repos/example/notes/contents" && url.searchParams.get("ref") === docsSha)
    return Response.json([{ name: "GUIDE.md", path: "GUIDE.md", type: "file" }]);
  if (path === "/repos/example/notes/contents/GUIDE.md" && url.searchParams.get("ref") === docsSha)
    return Response.json({
      name: "GUIDE.md",
      path: "GUIDE.md",
      type: "file",
      size: 8,
      encoding: "base64",
      content: Buffer.from("# Guide\n").toString("base64"),
    });
  if (
    /^\/repos\/example\/(calc|notes)\/contents$/.test(path) &&
    url.searchParams.get("ref") === demoSha
  )
    return Response.json([{ name: "README.md", path: "README.md", type: "file" }]);
  if (
    /^\/repos\/example\/(calc|notes)\/contents\/README\.md$/.test(path) &&
    url.searchParams.get("ref") === demoSha
  ) {
    const file = Buffer.from("# Fixture\nThis file was read from the pinned commit.\n");
    return Response.json({
      name: "README.md",
      path: "README.md",
      type: "file",
      size: file.length,
      encoding: "base64",
      content: file.toString("base64"),
    });
  }
  return Response.json({}, { status: 404 });
};

export function projectGitHub(access: string) {
  return github(access, testMode() ? fixtureFetch : fetch);
}

export async function sessionSource(
  client: ReturnType<typeof projectGitHub>,
  repo: string,
  commit: string,
  path: string,
) {
  try {
    return await client.content(repo, commit, path);
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) return null;
    throw error;
  }
}

export async function projectConnection(owner: string, config: GitHubConfig) {
  const access = await withProjectStore((store) => store.access(owner, config));
  if (!access) throw new HttpError(401, "Connect GitHub to continue.");
  return { login: access.login, client: projectGitHub(access.token) };
}

export async function resolveProjectRun(owner: string, projectId: string, sessionId?: string) {
  const config = projectConfig();
  if (!config) throw new HttpError(503, "GitHub project sessions are unavailable.");
  const { repo, project } = await authorizedProject(owner, projectId, config);
  if (repo.private)
    throw new HttpError(
      403,
      "Private projects can be browsed here. Hosted sessions require a public repository.",
    );
  const session = sessionId
    ? await withProjectStore((store) => store.session(owner, projectId, sessionId))
    : undefined;
  if (sessionId && !session) throw new HttpError(404, "Session not found.");
  return {
    url: `https://github.com/${repo.full_name}`,
    ref: session?.commitSha ?? project.commitSha,
  };
}

export async function authorizedProject(owner: string, projectId: string, config: GitHubConfig) {
  const project = await withProjectStore((store) => store.get(owner, projectId));
  if (!project) throw new HttpError(404, "Project not found.");
  const { client } = await projectConnection(owner, config);
  const [repo] = await client.authorizedRepos(project.installationId, [project.repositoryId]);
  if (!repo) throw new HttpError(404, "Project repository is unavailable.");
  return { client, repo, project };
}
