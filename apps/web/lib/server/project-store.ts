import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { DraftFilesSchema, type DraftSnapshot } from "@nanogent/core";
import { type PostgresRunStore, postgresSchema as schema } from "@nanogent/store";
import { and, asc, desc, eq, exists, isNotNull, isNull, sql } from "drizzle-orm";
import type { Project, ProjectInput, ProjectPin, ProjectSession } from "../projects";
import {
  mergeRecordId,
  type PrepareCommit,
  type PreparedCommit,
  sessionWorkBranch,
} from "../workspace-commit";
import { withWebDatabase } from "./db";
import { credentialsSchema, exchangeGitHub, type GitHubConfig, seal, unseal } from "./github-auth";
import { HttpError } from "./guard";
import { testMode } from "./settings";

type Connection = typeof schema.githubConnections.$inferSelect;
type Access = { login: string; token: string };
type DraftFileEdit = { path: string; text: string | null; deleted?: true };
type DraftEdit = DraftFileEdit & { version: number };
type WorkspaceDraft = DraftSnapshot & ProjectPin;
export type CommitRow = typeof schema.preparedCommits.$inferInsert;

function commitIdentity(owner: string, sessionId: string, request: PrepareCommit) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        owner,
        sessionId,
        request.version,
        request.base,
        request.message,
        request.paths.toSorted(),
      ]),
    )
    .digest("hex");
}

function commitRow(
  owner: string,
  sessionId: string,
  draft: WorkspaceDraft,
  request: PrepareCommit,
  id: string,
): CommitRow | undefined {
  if (request.base !== draft.commitSha || request.version !== draft.version) return undefined;
  const files = draft.files.filter(({ path }) => request.paths.includes(path));
  if (!files.length || files.length !== request.paths.length) return undefined;
  return {
    id,
    ownerId: owner,
    sessionId,
    baseBranch: draft.branch,
    baseCommit: draft.commitSha,
    workBranch: sessionWorkBranch(sessionId),
    draftVersion: draft.version,
    message: request.message,
    files,
    createdAt: new Date(),
  };
}

function summarizeCommit(row: CommitRow): PreparedCommit {
  const { id, baseBranch, baseCommit, workBranch, draftVersion, message } = row;
  return {
    id,
    baseBranch,
    baseCommit,
    workBranch,
    draftVersion,
    message,
    fileCount: row.files.length,
    ...(row.pushedAt && row.pushSha && { pushedSha: row.pushSha }),
  };
}

function editDraft(draft: DraftSnapshot, edits: readonly DraftFileEdit[]) {
  const files = new Map(draft.files.map(({ path, text }) => [path, text]));
  for (const { path, text, deleted } of edits) {
    if (text === null && !deleted) files.delete(path);
    else files.set(path, text);
  }
  const parsed = DraftFilesSchema.safeParse([...files].map(([path, text]) => ({ path, text })));
  if (!parsed.success) throw new HttpError(413, "Drafts can contain up to 20 files and 256 KiB.");
  return parsed.data;
}

type PublishedCommit = Pick<
  CommitRow,
  "pushSha" | "baseBranch" | "workBranch" | "message" | "draftVersion" | "baseCommit"
>;

export interface ProjectStore {
  list(owner: string): Promise<Project[]>;
  get(owner: string, id: string): Promise<Project | undefined>;
  save(owner: string, projects: ProjectInput[]): Promise<void>;
  updatePin(owner: string, id: string, expected: ProjectPin, pin: ProjectPin): Promise<boolean>;
  sessions(owner: string, projectId: string): Promise<ProjectSession[]>;
  session(owner: string, projectId: string, id: string): Promise<ProjectSession | undefined>;
  draft(owner: string, projectId: string, id: string): Promise<DraftSnapshot | undefined>;
  workspace(owner: string, projectId: string, id: string): Promise<WorkspaceDraft | undefined>;
  preparedCommits(owner: string, projectId: string, id: string): Promise<PreparedCommit[]>;
  withWorkBranchLock<T>(
    owner: string,
    projectId: string,
    sessionId: string,
    work: () => Promise<T>,
  ): Promise<T>;
  pendingWorkBranchMerge(
    owner: string,
    sessionId: string,
    sha: string,
  ): Promise<CommitRow | undefined>;
  reserveWorkBranchMerge(row: CommitRow): Promise<void>;
  latestPublished(owner: string, sessionId: string): Promise<PublishedCommit | undefined>;
  recordPullRequest(
    owner: string,
    projectId: string,
    sessionId: string,
    number: number,
  ): Promise<boolean>;
  pushDetails(
    owner: string,
    sessionId: string,
    id: string,
  ): Promise<{ commit?: CommitRow; latest?: PublishedCommit }>;
  reservePush(
    owner: string,
    sessionId: string,
    id: string,
    sha: string,
    parent: string | null,
  ): Promise<boolean>;
  recordPush(owner: string, sessionId: string, id: string, sha: string): Promise<boolean>;
  prepareCommit(
    owner: string,
    projectId: string,
    id: string,
    request: PrepareCommit,
  ): Promise<PreparedCommit | undefined>;
  advanceDraft(
    owner: string,
    projectId: string,
    id: string,
    version: number,
    from: string,
    to: string,
    files: DraftSnapshot["files"],
  ): Promise<number | undefined>;
  saveDraftFile(
    owner: string,
    projectId: string,
    id: string,
    edit: DraftEdit,
  ): Promise<number | undefined>;
  saveDraftFiles(
    owner: string,
    projectId: string,
    id: string,
    version: number,
    edits: readonly DraftFileEdit[],
  ): Promise<number | undefined>;
  createSession(
    owner: string,
    projectId: string,
    name: string,
  ): Promise<ProjectSession | undefined>;
  connect(row: Connection): Promise<void>;
  disconnect(owner: string): Promise<void>;
  access(owner: string, config: GitHubConfig): Promise<Access | null>;
}

const fields = {
  id: schema.projects.id,
  fullName: schema.projects.fullName,
  branch: schema.projects.branch,
  commitSha: schema.projects.commitSha,
  installationId: schema.projects.installationId,
  repositoryId: schema.projects.repositoryId,
};
const sessionFields = {
  id: schema.projectSessions.id,
  projectId: schema.projectSessions.projectId,
  name: schema.projectSessions.name,
  pullRequestNumber: schema.projectSessions.pullRequestNumber,
  branch: schema.projectSessions.branch,
  commitSha: schema.projectSessions.commitSha,
};
export const connectionScope = (owner: string) => `github-credentials:${owner}`;

function accessCredentials(row: Connection, config: GitHubConfig) {
  try {
    return credentialsSchema.parse(
      unseal(config.key, connectionScope(row.ownerId), row.credentials),
    );
  } catch {
    throw new HttpError(401, "Reconnect GitHub to continue.");
  }
}

export function createProjectStore(db: PostgresRunStore["db"]): ProjectStore {
  const ownerMatch = (owner: string) => eq(schema.githubConnections.ownerId, owner);
  const fresh = (row: Connection) => row.expiresAt.getTime() > Date.now() + 60_000;
  const ownedProject = (owner: string, id: string) =>
    and(eq(schema.projects.ownerId, owner), eq(schema.projects.id, id));
  const sessionRows = () =>
    db
      .select(sessionFields)
      .from(schema.projectSessions)
      .innerJoin(schema.projects, eq(schema.projects.id, schema.projectSessions.projectId));
  const ownedSession = (owner: string, projectId: string, id: string) =>
    and(
      eq(schema.projectSessions.id, id),
      eq(schema.projectSessions.projectId, projectId),
      exists(
        db
          .select({ id: schema.projects.id })
          .from(schema.projects)
          .where(ownedProject(owner, projectId)),
      ),
    );
  const draftFields = {
    version: schema.projectSessions.draftVersion,
    files: schema.projectSessions.draftFiles,
    branch: schema.projectSessions.branch,
    commitSha: schema.projectSessions.commitSha,
  };
  const branchCommits = (owner: string, sessionId: string) =>
    and(eq(schema.preparedCommits.ownerId, owner), eq(schema.preparedCommits.sessionId, sessionId));
  const latestPublished: ProjectStore["latestPublished"] = async (owner, sessionId) => {
    const { pushSha, baseBranch, workBranch, message, draftVersion, baseCommit, pushedAt } =
      schema.preparedCommits;
    const [row] = await db
      .select({ pushSha, baseBranch, workBranch, message, draftVersion, baseCommit })
      .from(schema.preparedCommits)
      .where(and(branchCommits(owner, sessionId), isNotNull(pushedAt)))
      .orderBy(desc(pushedAt))
      .limit(1);
    return row;
  };
  const byCommit = (owner: string, sessionId: string, id: string) =>
    and(branchCommits(owner, sessionId), eq(schema.preparedCommits.id, id));
  const readDraft = async (owner: string, projectId: string, id: string) =>
    (
      await db
        .select(draftFields)
        .from(schema.projectSessions)
        .where(ownedSession(owner, projectId, id))
    )[0];
  const saveDraftFiles: ProjectStore["saveDraftFiles"] = async (
    owner,
    projectId,
    id,
    version,
    edits,
  ) => {
    const draft = await readDraft(owner, projectId, id);
    if (!draft || draft.version !== version) return undefined;
    const [saved] = await db
      .update(schema.projectSessions)
      .set({ draftFiles: editDraft(draft, edits), draftVersion: version + 1 })
      .where(
        and(ownedSession(owner, projectId, id), eq(schema.projectSessions.draftVersion, version)),
      )
      .returning({ version: schema.projectSessions.draftVersion });
    return saved?.version;
  };
  return {
    list: (owner) =>
      db
        .select(fields)
        .from(schema.projects)
        .where(eq(schema.projects.ownerId, owner))
        .orderBy(asc(schema.projects.fullName)),
    get: async (owner, id) =>
      (await db.select(fields).from(schema.projects).where(ownedProject(owner, id)))[0],
    save: async (owner, projects) => {
      await db
        .insert(schema.projects)
        .values(projects.map((project) => ({ ...project, ownerId: owner })))
        .onConflictDoUpdate({
          target: [schema.projects.ownerId, schema.projects.repositoryId],
          set: { fullName: sql`excluded.full_name`, installationId: sql`excluded.installation_id` },
        });
    },
    updatePin: async (owner, id, expected, pin) => {
      const [updated] = await db
        .update(schema.projects)
        .set(pin)
        .where(
          and(
            ownedProject(owner, id),
            eq(schema.projects.branch, expected.branch),
            eq(schema.projects.commitSha, expected.commitSha),
          ),
        )
        .returning({ id: schema.projects.id });
      return !!updated;
    },
    sessions: (owner, projectId) =>
      sessionRows()
        .where(ownedProject(owner, projectId))
        .orderBy(desc(schema.projectSessions.createdAt), desc(schema.projectSessions.id)),
    session: async (owner, projectId, id) =>
      (
        await sessionRows().where(
          and(ownedProject(owner, projectId), eq(schema.projectSessions.id, id)),
        )
      )[0],
    workspace: readDraft,
    preparedCommits: (owner, projectId, id) =>
      db
        .select({
          id: schema.preparedCommits.id,
          baseBranch: schema.preparedCommits.baseBranch,
          baseCommit: schema.preparedCommits.baseCommit,
          workBranch: schema.preparedCommits.workBranch,
          draftVersion: schema.preparedCommits.draftVersion,
          message: schema.preparedCommits.message,
          fileCount: sql<number>`jsonb_array_length(${schema.preparedCommits.files})`,
          pushSha: schema.preparedCommits.pushSha,
          pushedAt: schema.preparedCommits.pushedAt,
        })
        .from(schema.preparedCommits)
        .innerJoin(
          schema.projectSessions,
          eq(schema.preparedCommits.sessionId, schema.projectSessions.id),
        )
        .where(
          and(
            ownedSession(owner, projectId, id),
            eq(schema.preparedCommits.ownerId, owner),
            sql`jsonb_array_length(${schema.preparedCommits.files}) > 0`,
          ),
        )
        .orderBy(desc(schema.preparedCommits.createdAt), desc(schema.preparedCommits.id))
        .limit(20)
        .then((rows) =>
          rows.map(({ pushSha, pushedAt, ...row }) => ({
            ...row,
            ...(pushedAt && pushSha && { pushedSha: pushSha }),
          })),
        ),
    withWorkBranchLock: (owner, projectId, sessionId, work) =>
      db.transaction(async (tx) => {
        const [row] = await tx
          .select({
            acquired: sql<boolean>`pg_try_advisory_xact_lock(hashtextextended(${`work-branch:${sessionId}`}, 0))`,
          })
          .from(schema.projectSessions)
          .where(ownedSession(owner, projectId, sessionId));
        if (!row) throw new HttpError(404, "Session not found.");
        if (!row.acquired)
          throw new HttpError(409, "This session already has a GitHub write in progress.");
        return work();
      }),
    pendingWorkBranchMerge: async (owner, sessionId, sha) => {
      const [row] = await db
        .select()
        .from(schema.preparedCommits)
        .where(
          and(
            byCommit(owner, sessionId, mergeRecordId(sessionId, sha)),
            isNull(schema.preparedCommits.pushedAt),
          ),
        );
      return row;
    },
    reserveWorkBranchMerge: async (row) => {
      await db.insert(schema.preparedCommits).values(row).onConflictDoNothing();
    },
    latestPublished,
    recordPullRequest: async (owner, projectId, sessionId, number) => {
      const [row] = await db
        .update(schema.projectSessions)
        .set({ pullRequestNumber: number })
        .where(ownedSession(owner, projectId, sessionId))
        .returning({ id: schema.projectSessions.id });
      return !!row;
    },
    pushDetails: async (owner, sessionId, id) => {
      const [commits, latest] = await Promise.all([
        db
          .select()
          .from(schema.preparedCommits)
          .where(byCommit(owner, sessionId, id)),
        latestPublished(owner, sessionId),
      ]);
      const [commit] = commits;
      return { ...(commit && { commit }), ...(latest && { latest }) };
    },
    reservePush: async (owner, sessionId, id, sha, parent) => {
      const [row] = await db
        .update(schema.preparedCommits)
        .set({ pushSha: sha, pushParent: parent })
        .where(and(byCommit(owner, sessionId, id), isNull(schema.preparedCommits.pushSha)))
        .returning({ id: schema.preparedCommits.id });
      return !!row;
    },
    recordPush: async (owner, sessionId, id, sha) => {
      const [row] = await db
        .update(schema.preparedCommits)
        .set({ pushedAt: sql`now()` })
        .where(and(byCommit(owner, sessionId, id), eq(schema.preparedCommits.pushSha, sha)))
        .returning({ id: schema.preparedCommits.id });
      return !!row;
    },
    prepareCommit: (owner, projectId, sessionId, request) =>
      db.transaction(async (tx) => {
        const [draft] = await tx
          .select(draftFields)
          .from(schema.projectSessions)
          .where(ownedSession(owner, projectId, sessionId))
          .for("update");
        if (!draft) return undefined;
        const id = commitIdentity(owner, sessionId, request);
        const [prior] = await tx
          .select()
          .from(schema.preparedCommits)
          .where(eq(schema.preparedCommits.id, id));
        if (prior) return summarizeCommit(prior);
        const row = commitRow(owner, sessionId, draft, request, id);
        if (!row) return undefined;
        await tx.insert(schema.preparedCommits).values(row);
        return summarizeCommit(row);
      }),
    draft: async (owner, projectId, id) => {
      const data = await readDraft(owner, projectId, id);
      return data && { version: data.version, files: data.files };
    },
    advanceDraft: async (owner, projectId, id, version, from, to, files) => {
      const [row] = await db
        .update(schema.projectSessions)
        .set({
          commitSha: to,
          draftVersion: version + 1,
          draftFiles: DraftFilesSchema.parse(files),
        })
        .where(
          and(
            ownedSession(owner, projectId, id),
            eq(schema.projectSessions.draftVersion, version),
            eq(schema.projectSessions.commitSha, from),
          ),
        )
        .returning({ version: schema.projectSessions.draftVersion });
      return row?.version;
    },
    saveDraftFiles,
    saveDraftFile: (owner, projectId, id, edit) =>
      saveDraftFiles(owner, projectId, id, edit.version, [edit]),
    createSession: async (owner, projectId, name) => {
      const [project] = await db
        .select(fields)
        .from(schema.projects)
        .where(ownedProject(owner, projectId));
      if (!project) return undefined;
      const [session] = await db
        .insert(schema.projectSessions)
        .values({ projectId, name, branch: project.branch, commitSha: project.commitSha })
        .returning(sessionFields);
      return session;
    },
    connect: async (row) => {
      const { ownerId, ...values } = row;
      await db
        .insert(schema.githubConnections)
        .values(row)
        .onConflictDoUpdate({ target: schema.githubConnections.ownerId, set: values });
    },
    disconnect: async (owner) => {
      await db.delete(schema.githubConnections).where(ownerMatch(owner));
    },
    access: async (owner, config) => {
      const [row] = await db.select().from(schema.githubConnections).where(ownerMatch(owner));
      if (!row) return null;
      if (fresh(row)) return { login: row.login, token: accessCredentials(row, config).access };
      return db.transaction(async (tx) => {
        await tx.execute(sql`set local lock_timeout = '10s'`);
        const [locked] = await tx
          .select()
          .from(schema.githubConnections)
          .where(ownerMatch(owner))
          .for("update");
        if (!locked) return null;
        const current = accessCredentials(locked, config);
        if (fresh(locked)) return { login: locked.login, token: current.access };
        const { credentials, expiresAt } = await exchangeGitHub(config, {
          refresh: current.refresh,
        });
        await tx
          .update(schema.githubConnections)
          .set({ credentials: seal(config.key, connectionScope(owner), credentials), expiresAt })
          .where(ownerMatch(owner));
        return { login: locked.login, token: credentials.access };
      });
    },
  };
}

const testState = globalThis as typeof globalThis & {
  nanogentProjects?: Map<string, Project[]>;
  nanogentProjectSessions?: Map<string, ProjectSession[]>;
  nanogentSessionDrafts?: Map<string, DraftSnapshot>;
  nanogentPreparedCommits?: Map<string, CommitRow>;
  nanogentPushLocks?: Set<string>;
  nanogentProjectDisconnected?: Set<string>;
};
function fakeProjectStore(): ProjectStore {
  testState.nanogentProjects ??= new Map();
  testState.nanogentProjectSessions ??= new Map();
  testState.nanogentSessionDrafts ??= new Map();
  testState.nanogentPreparedCommits ??= new Map();
  testState.nanogentPushLocks ??= new Set();
  testState.nanogentProjectDisconnected ??= new Set();
  const projects = testState.nanogentProjects;
  const sessions = testState.nanogentProjectSessions;
  const drafts = testState.nanogentSessionDrafts;
  const commits = testState.nanogentPreparedCommits;
  const pushLocks = testState.nanogentPushLocks;
  const disconnected = testState.nanogentProjectDisconnected;
  const findSession = (owner: string, projectId: string, id: string) =>
    projects.get(owner)?.some((project) => project.id === projectId)
      ? sessions.get(projectId)?.find((session) => session.id === id)
      : undefined;
  const saveDraftFiles: ProjectStore["saveDraftFiles"] = async (
    owner,
    projectId,
    id,
    version,
    edits,
  ) => {
    if (!findSession(owner, projectId, id)) return undefined;
    const draft = drafts.get(id) ?? { version: 0, files: [] };
    if (draft.version !== version) return undefined;
    const next = version + 1;
    drafts.set(id, { version: next, files: editDraft(draft, edits) });
    return next;
  };
  const findCommit = (owner: string, sessionId: string, id: string) => {
    const row = commits.get(id);
    return row?.ownerId === owner && row.sessionId === sessionId ? row : undefined;
  };
  const latestPublished: ProjectStore["latestPublished"] = async (owner, sessionId) =>
    [...commits.values()]
      .filter((row) => row.ownerId === owner && row.sessionId === sessionId && row.pushedAt)
      .sort((a, b) => (b.pushedAt?.getTime() ?? 0) - (a.pushedAt?.getTime() ?? 0))[0];
  return {
    list: async (owner) => projects.get(owner) ?? [],
    get: async (owner, id) => projects.get(owner)?.find((project) => project.id === id),
    save: async (owner, added) => {
      const current = projects.get(owner) ?? [];
      const saved = new Set(current.map((project) => project.repositoryId));
      projects.set(owner, [
        ...current,
        ...added
          .filter((project) => !saved.has(project.repositoryId))
          .map((project) => ({ ...project, id: randomUUID() })),
      ]);
    },
    updatePin: async (owner, id, expected, pin) => {
      const project = projects.get(owner)?.find((entry) => entry.id === id);
      if (
        !project ||
        project.branch !== expected.branch ||
        project.commitSha !== expected.commitSha
      )
        return false;
      Object.assign(project, pin);
      return true;
    },
    sessions: async (owner, projectId) =>
      projects.get(owner)?.some((project) => project.id === projectId)
        ? (sessions.get(projectId) ?? [])
        : [],
    session: async (owner, projectId, id) => findSession(owner, projectId, id),
    draft: async (owner, projectId, id) =>
      findSession(owner, projectId, id) ? (drafts.get(id) ?? { version: 0, files: [] }) : undefined,
    workspace: async (owner, projectId, id) => {
      const session = findSession(owner, projectId, id);
      if (!session) return undefined;
      return {
        ...(drafts.get(id) ?? { version: 0, files: [] }),
        branch: session.branch,
        commitSha: session.commitSha,
      };
    },
    preparedCommits: async (owner, projectId, id) =>
      findSession(owner, projectId, id)
        ? [...commits.values()]
            .filter((row) => row.sessionId === id && row.ownerId === owner && row.files.length)
            .reverse()
            .slice(0, 20)
            .map(summarizeCommit)
        : [],
    withWorkBranchLock: async (owner, projectId, sessionId, work) => {
      if (!findSession(owner, projectId, sessionId)) throw new HttpError(404, "Session not found.");
      if (pushLocks.has(sessionId))
        throw new HttpError(409, "This session already has a GitHub write in progress.");
      pushLocks.add(sessionId);
      try {
        return await work();
      } finally {
        pushLocks.delete(sessionId);
      }
    },
    pendingWorkBranchMerge: async (owner, sessionId, sha) => {
      const row = findCommit(owner, sessionId, mergeRecordId(sessionId, sha));
      return row?.pushedAt ? undefined : row;
    },
    reserveWorkBranchMerge: async (row) => {
      if (!commits.has(row.id)) commits.set(row.id, row);
    },
    latestPublished,
    recordPullRequest: async (owner, projectId, sessionId, number) => {
      const session = findSession(owner, projectId, sessionId);
      if (!session) return false;
      session.pullRequestNumber = number;
      return true;
    },
    pushDetails: async (owner, sessionId, id) => {
      const commit = findCommit(owner, sessionId, id);
      const latest = await latestPublished(owner, sessionId);
      return { ...(commit && { commit }), ...(latest && { latest }) };
    },
    reservePush: async (owner, sessionId, id, sha, parent) => {
      const commit = findCommit(owner, sessionId, id);
      if (!commit || commit.pushSha) return false;
      Object.assign(commit, { pushSha: sha, pushParent: parent });
      return true;
    },
    recordPush: async (owner, sessionId, id, sha) => {
      const commit = findCommit(owner, sessionId, id);
      if (commit?.pushSha !== sha) return false;
      commit.pushedAt = new Date();
      return true;
    },
    prepareCommit: async (owner, projectId, sessionId, request) => {
      const session = findSession(owner, projectId, sessionId);
      if (!session) return undefined;
      const id = commitIdentity(owner, sessionId, request);
      const prior = commits.get(id);
      if (prior) return summarizeCommit(prior);
      const draft = drafts.get(sessionId) ?? { version: 0, files: [] };
      const row = commitRow(owner, sessionId, { ...draft, ...session }, request, id);
      if (!row) return undefined;
      commits.set(id, row);
      return summarizeCommit(row);
    },
    advanceDraft: async (owner, projectId, id, version, from, to, files) => {
      const session = findSession(owner, projectId, id);
      if (!session || session.commitSha !== from || (drafts.get(id)?.version ?? 0) !== version)
        return undefined;
      drafts.set(id, { version: version + 1, files: DraftFilesSchema.parse(files) });
      session.commitSha = to;
      return version + 1;
    },
    saveDraftFiles,
    saveDraftFile: (owner, projectId, id, edit) =>
      saveDraftFiles(owner, projectId, id, edit.version, [edit]),
    createSession: async (owner, projectId, name) => {
      const project = projects.get(owner)?.find((candidate) => candidate.id === projectId);
      if (!project) return undefined;
      const session = {
        id: randomUUID(),
        projectId,
        name,
        branch: project.branch,
        commitSha: project.commitSha,
      };
      sessions.set(projectId, [session, ...(sessions.get(projectId) ?? [])]);
      return session;
    },
    connect: async ({ ownerId }) => void disconnected.delete(ownerId),
    disconnect: async (owner) => void disconnected.add(owner),
    access: async (owner) =>
      !owner.endsWith("2") && !disconnected.has(owner)
        ? { login: "example", token: "scripted" }
        : null,
  };
}

export function withProjectStore<T>(work: (store: ProjectStore) => Promise<T>) {
  return testMode()
    ? work(fakeProjectStore())
    : withWebDatabase((db) => work(createProjectStore(db)));
}
