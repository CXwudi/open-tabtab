import { serializeWorkspace } from "@/services/json-transfer";
import {
  getSyncSettings,
  getWorkspace,
  getWorkspaceUpdatedAt,
  mutateSyncSettings,
  mutateWorkspace,
} from "@/services/storage";
import {
  type OpenTabTabExportV1,
  ensureUniqueWorkspaceIds,
  openTabTabExportV1Schema,
  sanitizeWorkspaceFavicons,
} from "@/types/schema";

export const GIST_API_BASE = "https://api.github.com/gists";
export const GIST_SYNC_FILENAME = "open-tabtab-sync.json";
export const GIST_SYNC_DESCRIPTION = "Open TabTab Sync";

const MAX_GIST_LIST_PAGES = 5;
const GISTS_PER_PAGE = 100;

export type GistSyncErrorCode =
  | "MISSING_TOKEN"
  | "AUTH_ERROR"
  | "NOT_FOUND"
  | "RATE_LIMITED"
  | "NETWORK_ERROR"
  | "INVALID_PAYLOAD"
  | "API_ERROR";

export class GistSyncError extends Error {
  readonly code: GistSyncErrorCode;
  readonly status?: number;

  constructor(
    code: GistSyncErrorCode,
    message: string,
    options?: ErrorOptions & { status?: number },
  ) {
    super(message, options);
    this.name = "GistSyncError";
    this.code = code;
    this.status = options?.status;
  }
}

export interface GistSyncOptions {
  fetchImpl?: typeof fetch;
}

export interface ManualGistSyncOptions extends GistSyncOptions {
  force?: boolean;
  /** Optional confirmation snapshot bounds verified before executing a forced overwrite. */
  expectedToken?: string;
  expectedGistId?: string;
  expectedLocalUpdatedAt?: number;
  expectedRemoteUpdatedAt?: number;
}

export type AutoSyncResult =
  | { action: "pulled"; workspace: OpenTabTabExportV1; gistId: string }
  | { action: "pushed"; workspace: OpenTabTabExportV1; gistId: string }
  | { action: "created"; workspace: OpenTabTabExportV1; gistId: string }
  | {
      action: "noop";
      reason: "fresh-local" | "up-to-date";
      workspace: OpenTabTabExportV1;
      gistId: string | null;
    };

export type PushToGistResult =
  | { action: "pushed" | "created"; workspace: OpenTabTabExportV1; gistId: string }
  | {
      action: "needs-confirm";
      localUpdatedAt: number;
      remoteUpdatedAt: number;
      gistId: string;
    };

export type PullFromGistResult =
  | { action: "pulled"; workspace: OpenTabTabExportV1; gistId: string }
  | {
      action: "needs-confirm";
      localUpdatedAt: number;
      remoteUpdatedAt: number;
      gistId: string;
    };

interface GitHubGistFile {
  filename?: unknown;
  content?: unknown;
  truncated?: unknown;
  raw_url?: unknown;
}

interface GitHubGistRecord {
  id: string;
  public?: unknown;
  files?: Record<string, GitHubGistFile | undefined>;
}

interface RemoteGistState {
  gistId: string;
  workspace: OpenTabTabExportV1;
}

let syncLockTail: Promise<void> = Promise.resolve();
let inFlightAutoSync: Promise<AutoSyncResult> | null = null;

function withLocalSyncLock<T>(task: () => Promise<T>): Promise<T> {
  const previous = syncLockTail;
  const resultPromise = previous.then(task);
  syncLockTail = resultPromise.then(
    () => undefined,
    () => undefined,
  );
  return resultPromise;
}

/**
 * Acquires an origin-wide Web Lock (`open-tabtab:gist-sync`) so concurrent dashboard tabs
 * and the background service worker never race on Gist discovery, creation, or PATCH updates.
 */
function withSyncLock<T>(task: () => Promise<T>): Promise<T> {
  const lockManager = globalThis.navigator?.locks;
  if (typeof lockManager?.request === "function") {
    return lockManager.request("open-tabtab:gist-sync", () => task());
  }
  return withLocalSyncLock(task);
}

function resolveFetch(options?: GistSyncOptions): typeof fetch {
  return options?.fetchImpl ?? globalThis.fetch;
}

function buildGitHubHeaders(token: string, hasJsonBody = false): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (hasJsonBody) {
    headers["Content-Type"] = "application/json";
  }
  return headers;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isGitHubGistRecord(value: unknown): value is GitHubGistRecord {
  if (!isPlainRecord(value) || typeof value.id !== "string" || value.id.length === 0) {
    return false;
  }
  if (value.files !== undefined && !isPlainRecord(value.files)) {
    return false;
  }
  return true;
}

function isSecretGist(gist: GitHubGistRecord): boolean {
  return gist.public === false;
}

async function readErrorMessage(response: Response): Promise<string> {
  try {
    const text = await response.text();
    if (!text) {
      return `GitHub API returned HTTP ${response.status}.`;
    }
    try {
      const parsed: unknown = JSON.parse(text);
      if (isPlainRecord(parsed) && typeof parsed.message === "string" && parsed.message.trim()) {
        return parsed.message.trim();
      }
    } catch {
      // Response body was not JSON; fall back to plain status message.
    }
    return text.slice(0, 200);
  } catch {
    return `GitHub API returned HTTP ${response.status}.`;
  }
}

async function createHttpError(response: Response): Promise<GistSyncError> {
  const apiMessage = await readErrorMessage(response);
  const status = response.status;

  if (status === 401) {
    return new GistSyncError("AUTH_ERROR", "GitHub token is invalid or expired.", { status });
  }

  if (status === 403) {
    const rateLimitRemaining = response.headers.get("x-ratelimit-remaining");
    const retryAfter = response.headers.get("retry-after");
    if (
      rateLimitRemaining === "0" ||
      retryAfter !== null ||
      apiMessage.toLowerCase().includes("rate limit")
    ) {
      return new GistSyncError(
        "RATE_LIMITED",
        "GitHub API rate limit exceeded. Please try again later.",
        { status },
      );
    }
    return new GistSyncError(
      "AUTH_ERROR",
      "GitHub token does not have permission to access Gists.",
      { status },
    );
  }

  if (status === 429) {
    return new GistSyncError(
      "RATE_LIMITED",
      "GitHub API rate limit exceeded. Please try again later.",
      { status },
    );
  }

  if (status === 404) {
    return new GistSyncError("NOT_FOUND", "GitHub sync Gist was not found.", { status });
  }

  return new GistSyncError("API_ERROR", apiMessage, { status });
}

async function fetchJsonWithAuth(
  fetchFn: typeof fetch,
  url: string,
  token: string,
  init: { method: "GET" | "POST" | "PATCH"; body?: string },
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchFn(url, {
      method: init.method,
      headers: buildGitHubHeaders(token, init.body !== undefined),
      body: init.body,
    });
  } catch (error) {
    throw new GistSyncError(
      "NETWORK_ERROR",
      "Unable to reach GitHub Gist API. Check your internet connection.",
      { cause: error },
    );
  }

  if (!response.ok) {
    throw await createHttpError(response);
  }

  try {
    return await response.json();
  } catch (error) {
    throw new GistSyncError("INVALID_PAYLOAD", "GitHub Gist API returned malformed JSON.", {
      cause: error,
    });
  }
}

async function fetchRawGistContent(fetchFn: typeof fetch, rawUrl: string): Promise<string> {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch (error) {
    throw new GistSyncError("INVALID_PAYLOAD", "GitHub Gist raw_url is invalid.", { cause: error });
  }

  if (parsedUrl.protocol !== "https:") {
    throw new GistSyncError("INVALID_PAYLOAD", "GitHub Gist raw_url must use HTTPS.");
  }

  // Intentionally omit Authorization header: secret gist raw_url is self-authenticated
  // and sending Authorization to gist.githubusercontent.com triggers CORS failures.
  let response: Response;
  try {
    response = await fetchFn(rawUrl, { method: "GET" });
  } catch (error) {
    throw new GistSyncError("NETWORK_ERROR", "Unable to download full Gist content from GitHub.", {
      cause: error,
    });
  }

  if (!response.ok) {
    throw await createHttpError(response);
  }

  return response.text();
}

function parseRemoteWorkspaceText(rawText: string): OpenTabTabExportV1 {
  let decoded: unknown;
  try {
    decoded = JSON.parse(rawText);
  } catch (error) {
    throw new GistSyncError(
      "INVALID_PAYLOAD",
      `Remote ${GIST_SYNC_FILENAME} does not contain valid JSON.`,
      { cause: error },
    );
  }

  const parsed = openTabTabExportV1Schema.safeParse(decoded);
  if (!parsed.success) {
    throw new GistSyncError(
      "INVALID_PAYLOAD",
      `Remote ${GIST_SYNC_FILENAME} does not match the Open TabTab v1 schema.`,
      { cause: parsed.error },
    );
  }

  return ensureUniqueWorkspaceIds(sanitizeWorkspaceFavicons(parsed.data));
}

async function extractWorkspaceFromGist(
  gist: GitHubGistRecord,
  token: string,
  fetchFn: typeof fetch,
): Promise<OpenTabTabExportV1 | null> {
  const file = gist.files?.[GIST_SYNC_FILENAME];
  if (!file || !isPlainRecord(file)) {
    return null;
  }

  const isTruncated = file.truncated === true;
  if (!isTruncated && typeof file.content === "string") {
    return parseRemoteWorkspaceText(file.content);
  }

  if (typeof file.raw_url === "string" && file.raw_url.trim().length > 0) {
    const rawText = await fetchRawGistContent(fetchFn, file.raw_url.trim());
    return parseRemoteWorkspaceText(rawText);
  }

  // Fallback: fetch the full gist record when list responses omit both content and raw_url.
  const fullGistPayload = await fetchJsonWithAuth(
    fetchFn,
    `${GIST_API_BASE}/${encodeURIComponent(gist.id)}`,
    token,
    { method: "GET" },
  );
  if (!isGitHubGistRecord(fullGistPayload)) {
    throw new GistSyncError("INVALID_PAYLOAD", "GitHub returned an invalid Gist payload.");
  }
  if (!isSecretGist(fullGistPayload)) {
    return null;
  }

  const fullFile = fullGistPayload.files?.[GIST_SYNC_FILENAME];
  if (!fullFile || !isPlainRecord(fullFile)) {
    return null;
  }

  if (fullFile.truncated !== true && typeof fullFile.content === "string") {
    return parseRemoteWorkspaceText(fullFile.content);
  }

  if (typeof fullFile.raw_url === "string" && fullFile.raw_url.trim().length > 0) {
    const rawText = await fetchRawGistContent(fetchFn, fullFile.raw_url.trim());
    return parseRemoteWorkspaceText(rawText);
  }

  throw new GistSyncError(
    "INVALID_PAYLOAD",
    `Remote Gist is missing content for ${GIST_SYNC_FILENAME}.`,
  );
}

async function scanForSyncGist(
  token: string,
  fetchFn: typeof fetch,
): Promise<GitHubGistRecord | null> {
  for (let page = 1; page <= MAX_GIST_LIST_PAGES; page += 1) {
    const url = `${GIST_API_BASE}?per_page=${GISTS_PER_PAGE}&page=${page}`;
    const payload = await fetchJsonWithAuth(fetchFn, url, token, { method: "GET" });
    if (!Array.isArray(payload)) {
      throw new GistSyncError("INVALID_PAYLOAD", "GitHub Gist list response was not an array.");
    }

    for (const item of payload) {
      if (isGitHubGistRecord(item) && isSecretGist(item) && item.files?.[GIST_SYNC_FILENAME]) {
        return item;
      }
    }

    if (payload.length < GISTS_PER_PAGE) {
      break;
    }
  }

  return null;
}

async function updateCachedGistIdForToken(token: string, gistId: string | null): Promise<void> {
  await mutateSyncSettings((current) => {
    if (current.githubToken.trim() !== token) {
      return current;
    }
    if (current.gistId === gistId) {
      return current;
    }
    return {
      ...current,
      gistId,
    };
  });
}

/**
 * Self-healing Gist lookup: checks cached `gistId` first (verifying `public === false`),
 * clearing and scanning up to 5 pages of 100 secret Gists if deleted (`404`), made public,
 * or missing `open-tabtab-sync.json`. Truncated files are downloaded via `raw_url` without
 * sending `Authorization` headers to avoid CORS failures on `gist.githubusercontent.com`.
 */
async function discoverRemoteGist(
  token: string,
  cachedGistId: string | null,
  fetchFn: typeof fetch,
): Promise<RemoteGistState | null> {
  const trimmedCachedId = cachedGistId?.trim() || null;

  if (trimmedCachedId) {
    try {
      const payload = await fetchJsonWithAuth(
        fetchFn,
        `${GIST_API_BASE}/${encodeURIComponent(trimmedCachedId)}`,
        token,
        { method: "GET" },
      );

      if (!isGitHubGistRecord(payload)) {
        throw new GistSyncError("INVALID_PAYLOAD", "GitHub returned an invalid Gist payload.");
      }

      if (isSecretGist(payload)) {
        const workspace = await extractWorkspaceFromGist(payload, token, fetchFn);
        if (workspace) {
          return { gistId: payload.id, workspace };
        }
      }

      // The cached Gist is public or no longer contains our sync file; clear and re-discover a secret Gist.
      await updateCachedGistIdForToken(token, null);
    } catch (error) {
      if (error instanceof GistSyncError && error.code === "NOT_FOUND") {
        await updateCachedGistIdForToken(token, null);
      } else {
        throw error;
      }
    }
  }

  const discovered = await scanForSyncGist(token, fetchFn);
  if (!discovered) {
    return null;
  }

  await updateCachedGistIdForToken(token, discovered.id);
  const workspace = await extractWorkspaceFromGist(discovered, token, fetchFn);
  if (!workspace) {
    return null;
  }

  return { gistId: discovered.id, workspace };
}

async function resolveVerifiedSecretGistId(
  token: string,
  cachedGistId: string | null,
  fetchFn: typeof fetch,
): Promise<string | null> {
  const trimmedCachedId = cachedGistId?.trim() || null;
  if (trimmedCachedId) {
    try {
      const payload = await fetchJsonWithAuth(
        fetchFn,
        `${GIST_API_BASE}/${encodeURIComponent(trimmedCachedId)}`,
        token,
        { method: "GET" },
      );
      if (isGitHubGistRecord(payload) && isSecretGist(payload)) {
        return payload.id;
      }
      await updateCachedGistIdForToken(token, null);
    } catch (error) {
      if (error instanceof GistSyncError && error.code === "NOT_FOUND") {
        await updateCachedGistIdForToken(token, null);
      } else {
        throw error;
      }
    }
  }

  const discovered = await scanForSyncGist(token, fetchFn);
  if (discovered) {
    await updateCachedGistIdForToken(token, discovered.id);
    return discovered.id;
  }

  return null;
}

async function createSecretSyncGist(
  token: string,
  workspace: OpenTabTabExportV1,
  fetchFn: typeof fetch,
): Promise<string> {
  const payload = await fetchJsonWithAuth(fetchFn, GIST_API_BASE, token, {
    method: "POST",
    body: JSON.stringify({
      description: GIST_SYNC_DESCRIPTION,
      public: false,
      files: {
        [GIST_SYNC_FILENAME]: {
          content: serializeWorkspace(workspace),
        },
      },
    }),
  });

  if (!isGitHubGistRecord(payload)) {
    throw new GistSyncError("INVALID_PAYLOAD", "GitHub did not return a valid created Gist ID.");
  }

  return payload.id;
}

async function patchSyncGist(
  token: string,
  gistId: string,
  workspace: OpenTabTabExportV1,
  fetchFn: typeof fetch,
): Promise<string> {
  const payload = await fetchJsonWithAuth(
    fetchFn,
    `${GIST_API_BASE}/${encodeURIComponent(gistId)}`,
    token,
    {
      method: "PATCH",
      body: JSON.stringify({
        description: GIST_SYNC_DESCRIPTION,
        files: {
          [GIST_SYNC_FILENAME]: {
            content: serializeWorkspace(workspace),
          },
        },
      }),
    },
  );

  if (!isGitHubGistRecord(payload)) {
    return gistId;
  }

  return payload.id;
}

async function forcePushToSecretGist(
  token: string,
  cachedGistId: string | null,
  workspace: OpenTabTabExportV1,
  fetchFn: typeof fetch,
): Promise<{ action: "pushed" | "created"; gistId: string }> {
  const verifiedId = await resolveVerifiedSecretGistId(token, cachedGistId, fetchFn);

  if (verifiedId) {
    try {
      const updatedId = await patchSyncGist(token, verifiedId, workspace, fetchFn);
      return { action: "pushed", gistId: updatedId };
    } catch (error) {
      if (!(error instanceof GistSyncError && error.code === "NOT_FOUND")) {
        throw error;
      }

      await updateCachedGistIdForToken(token, null);
      const rediscovered = await scanForSyncGist(token, fetchFn);
      if (rediscovered) {
        const updatedId = await patchSyncGist(token, rediscovered.id, workspace, fetchFn);
        return { action: "pushed", gistId: updatedId };
      }
    }
  }

  const createdId = await createSecretSyncGist(token, workspace, fetchFn);
  return { action: "created", gistId: createdId };
}

async function applyRemotePullAtomically(
  remoteWorkspace: OpenTabTabExportV1,
  shouldApply: (current: OpenTabTabExportV1) => boolean,
): Promise<{ applied: boolean; workspace: OpenTabTabExportV1 }> {
  let applied = false;
  const workspace = await mutateWorkspace(
    (current) => {
      if (!shouldApply(current)) {
        return current;
      }
      applied = true;
      return remoteWorkspace;
    },
    { preserveUpdatedAt: true, markPendingSync: false },
  );

  return { applied, workspace };
}

async function markSynced(
  token: string,
  gistId: string | null,
  syncedLocalUpdatedAt: number | null,
  options?: { updateLastSyncedAt?: boolean },
): Promise<void> {
  await mutateSyncSettings(async (current) => {
    if (current.githubToken.trim() !== token) {
      return current;
    }

    let keepPendingSync = false;
    if (syncedLocalUpdatedAt !== null && current.autoSync) {
      const latestUpdatedAt = await getWorkspaceUpdatedAt();
      if (latestUpdatedAt > syncedLocalUpdatedAt) {
        keepPendingSync = true;
      }
    }

    return {
      ...current,
      gistId,
      pendingSync: keepPendingSync,
      lastSyncError: null,
      ...(options?.updateLastSyncedAt === false ? {} : { lastSyncedAt: Date.now() }),
    };
  });
}

function redactToken(message: string, token?: string): string {
  const trimmed = token?.trim();
  if (!trimmed || !message.includes(trimmed)) {
    return message;
  }
  return message.replaceAll(trimmed, "[redacted]");
}

function normalizeError(error: unknown, token?: string): GistSyncError {
  if (error instanceof GistSyncError) {
    const safeMessage = redactToken(error.message, token);
    if (safeMessage === error.message) {
      return error;
    }
    return new GistSyncError(error.code, safeMessage, {
      cause: error.cause,
      status: error.status,
    });
  }
  const rawMessage = error instanceof Error ? error.message : "Unexpected GitHub Gist sync error.";
  return new GistSyncError("API_ERROR", redactToken(rawMessage, token), { cause: error });
}

async function persistSyncError(error: unknown, token?: string): Promise<GistSyncError> {
  const syncError = normalizeError(error, token);
  await mutateSyncSettings((current) => {
    if (token !== undefined && current.githubToken.trim() !== token) {
      return current;
    }
    return {
      ...current,
      lastSyncError: syncError.message,
    };
  });
  return syncError;
}

async function requireToken(): Promise<{ token: string; cachedGistId: string | null }> {
  const syncSettings = await getSyncSettings();
  const token = syncSettings.githubToken.trim();
  if (!token) {
    throw new GistSyncError(
      "MISSING_TOKEN",
      "GitHub personal access token is required for Gist sync.",
    );
  }
  return { token, cachedGistId: syncSettings.gistId };
}

function isFreshOrEmptyWorkspace(workspace: OpenTabTabExportV1): boolean {
  return workspace.updatedAt === 0 || workspace.spaces.length === 0;
}

async function isTokenStillActive(token: string): Promise<boolean> {
  const current = await getSyncSettings();
  return current.githubToken.trim() === token;
}

async function runAutoSync(options?: GistSyncOptions): Promise<AutoSyncResult> {
  const fetchFn = resolveFetch(options);
  let activeToken: string | undefined;

  try {
    const { token, cachedGistId } = await requireToken();
    activeToken = token;

    let remote = await discoverRemoteGist(token, cachedGistId, fetchFn);

    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (!(await isTokenStillActive(token))) {
        return {
          action: "noop",
          reason: "up-to-date",
          workspace: await getWorkspace(),
          gistId: null,
        };
      }

      if (!remote) {
        const latestLocal = await getWorkspace();
        if (isFreshOrEmptyWorkspace(latestLocal)) {
          await markSynced(token, null, latestLocal.updatedAt, { updateLastSyncedAt: false });
          return {
            action: "noop",
            reason: "fresh-local",
            workspace: latestLocal,
            gistId: null,
          };
        }

        const createdId = await createSecretSyncGist(token, latestLocal, fetchFn);
        await markSynced(token, createdId, latestLocal.updatedAt);
        return { action: "created", workspace: latestLocal, gistId: createdId };
      }

      const activeRemote = remote;

      // Atomically check current local state against remote and pull if remote wins or local is fresh/empty.
      const pullAttempt = await applyRemotePullAtomically(
        activeRemote.workspace,
        (current) =>
          isFreshOrEmptyWorkspace(current) || activeRemote.workspace.updatedAt > current.updatedAt,
      );

      if (pullAttempt.applied) {
        await markSynced(token, activeRemote.gistId, activeRemote.workspace.updatedAt);
        return { action: "pulled", workspace: pullAttempt.workspace, gistId: activeRemote.gistId };
      }

      const latestLocal = pullAttempt.workspace;
      if (latestLocal.updatedAt === activeRemote.workspace.updatedAt) {
        await markSynced(token, activeRemote.gistId, latestLocal.updatedAt);
        return {
          action: "noop",
          reason: "up-to-date",
          workspace: latestLocal,
          gistId: activeRemote.gistId,
        };
      }

      // Guard exact payload before PATCH so empty workspaces are never auto-pushed.
      if (isFreshOrEmptyWorkspace(latestLocal)) {
        await markSynced(token, activeRemote.gistId, latestLocal.updatedAt, {
          updateLastSyncedAt: false,
        });
        return {
          action: "noop",
          reason: "fresh-local",
          workspace: latestLocal,
          gistId: activeRemote.gistId,
        };
      }

      try {
        const updatedId = await patchSyncGist(token, activeRemote.gistId, latestLocal, fetchFn);
        await markSynced(token, updatedId, latestLocal.updatedAt);
        return { action: "pushed", workspace: latestLocal, gistId: updatedId };
      } catch (error) {
        if (attempt === 0 && error instanceof GistSyncError && error.code === "NOT_FOUND") {
          // Gist was deleted between discovery and PATCH: clear cache, re-discover, and re-run LWW safely.
          await updateCachedGistIdForToken(token, null);
          remote = await discoverRemoteGist(token, null, fetchFn);
          continue;
        }
        throw error;
      }
    }

    throw new GistSyncError("NOT_FOUND", "GitHub sync Gist was deleted during sync.");
  } catch (error) {
    throw await persistSyncError(error, activeToken);
  }
}

async function runPushToGist(options?: ManualGistSyncOptions): Promise<PushToGistResult> {
  const fetchFn = resolveFetch(options);
  let activeToken: string | undefined;

  try {
    const { token, cachedGistId } = await requireToken();
    activeToken = token;

    if (options?.expectedToken !== undefined && options.expectedToken.trim() !== token) {
      throw new GistSyncError(
        "AUTH_ERROR",
        "GitHub token changed before confirmation. Please retry push.",
      );
    }

    const hasConfirmationBounds =
      options?.expectedGistId !== undefined ||
      options?.expectedLocalUpdatedAt !== undefined ||
      options?.expectedRemoteUpdatedAt !== undefined;

    if (options?.force && !hasConfirmationBounds) {
      const latestLocal = await getWorkspace();
      if (!(await isTokenStillActive(token))) {
        throw new GistSyncError("AUTH_ERROR", "GitHub token changed during push.");
      }
      const pushed = await forcePushToSecretGist(token, cachedGistId, latestLocal, fetchFn);
      if (!(await isTokenStillActive(token))) {
        throw new GistSyncError("AUTH_ERROR", "GitHub token changed during push.");
      }
      await markSynced(token, pushed.gistId, latestLocal.updatedAt);
      return { action: pushed.action, workspace: latestLocal, gistId: pushed.gistId };
    }

    let remote = await discoverRemoteGist(token, cachedGistId, fetchFn);

    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (!(await isTokenStillActive(token))) {
        throw new GistSyncError("AUTH_ERROR", "GitHub token changed during push.");
      }

      const latestLocal = await getWorkspace();

      if (options?.force && hasConfirmationBounds) {
        // Re-verify the confirmed target Gist and timestamps before executing a forced overwrite.
        const remoteMatches =
          remote !== null &&
          (options.expectedGistId === undefined || remote.gistId === options.expectedGistId) &&
          (options.expectedRemoteUpdatedAt === undefined ||
            remote.workspace.updatedAt === options.expectedRemoteUpdatedAt);
        const localMatches =
          options.expectedLocalUpdatedAt === undefined ||
          latestLocal.updatedAt === options.expectedLocalUpdatedAt;

        if (remote && (!remoteMatches || !localMatches)) {
          const activeRemote = remote;
          await mutateSyncSettings((current) =>
            current.githubToken.trim() === token
              ? { ...current, gistId: activeRemote.gistId, lastSyncError: null }
              : current,
          );
          return {
            action: "needs-confirm",
            localUpdatedAt: latestLocal.updatedAt,
            remoteUpdatedAt: activeRemote.workspace.updatedAt,
            gistId: activeRemote.gistId,
          };
        }
      } else if (remote && remote.workspace.updatedAt > latestLocal.updatedAt) {
        const activeRemote = remote;
        await mutateSyncSettings((current) =>
          current.githubToken.trim() === token
            ? { ...current, gistId: activeRemote.gistId, lastSyncError: null }
            : current,
        );
        return {
          action: "needs-confirm",
          localUpdatedAt: latestLocal.updatedAt,
          remoteUpdatedAt: activeRemote.workspace.updatedAt,
          gistId: activeRemote.gistId,
        };
      }

      if (!remote) {
        if (options?.expectedGistId !== undefined) {
          throw new GistSyncError(
            "NOT_FOUND",
            "Confirmed GitHub sync Gist no longer exists. Please retry push.",
          );
        }
        const createdId = await createSecretSyncGist(token, latestLocal, fetchFn);
        await markSynced(token, createdId, latestLocal.updatedAt);
        return { action: "created", workspace: latestLocal, gistId: createdId };
      }

      try {
        const updatedId = await patchSyncGist(token, remote.gistId, latestLocal, fetchFn);
        await markSynced(token, updatedId, latestLocal.updatedAt);
        return { action: "pushed", workspace: latestLocal, gistId: updatedId };
      } catch (error) {
        if (attempt === 0 && error instanceof GistSyncError && error.code === "NOT_FOUND") {
          await updateCachedGistIdForToken(token, null);
          remote = await discoverRemoteGist(token, null, fetchFn);
          continue;
        }
        throw error;
      }
    }

    throw new GistSyncError("NOT_FOUND", "GitHub sync Gist was deleted during push.");
  } catch (error) {
    throw await persistSyncError(error, activeToken);
  }
}

async function runPullFromGist(options?: ManualGistSyncOptions): Promise<PullFromGistResult> {
  const fetchFn = resolveFetch(options);
  let activeToken: string | undefined;

  try {
    const { token, cachedGistId } = await requireToken();
    activeToken = token;

    if (options?.expectedToken !== undefined && options.expectedToken.trim() !== token) {
      throw new GistSyncError(
        "AUTH_ERROR",
        "GitHub token changed before confirmation. Please retry pull.",
      );
    }

    const remote = await discoverRemoteGist(token, cachedGistId, fetchFn);
    if (!remote) {
      throw new GistSyncError("NOT_FOUND", "No Open TabTab sync Gist was found on GitHub.");
    }

    if (!(await isTokenStillActive(token))) {
      throw new GistSyncError("AUTH_ERROR", "GitHub token changed during pull.");
    }

    const hasConfirmationBounds =
      options?.expectedGistId !== undefined ||
      options?.expectedLocalUpdatedAt !== undefined ||
      options?.expectedRemoteUpdatedAt !== undefined;

    if (options?.force && hasConfirmationBounds) {
      const gistMatches =
        options.expectedGistId === undefined || remote.gistId === options.expectedGistId;
      const remoteMatches =
        options.expectedRemoteUpdatedAt === undefined ||
        remote.workspace.updatedAt === options.expectedRemoteUpdatedAt;
      if (!gistMatches || !remoteMatches) {
        const currentLocal = await getWorkspace();
        await mutateSyncSettings((current) =>
          current.githubToken.trim() === token
            ? { ...current, gistId: remote.gistId, lastSyncError: null }
            : current,
        );
        return {
          action: "needs-confirm",
          localUpdatedAt: currentLocal.updatedAt,
          remoteUpdatedAt: remote.workspace.updatedAt,
          gistId: remote.gistId,
        };
      }
    }

    // Compare against current storage and apply atomically inside the workspace lock.
    const pullAttempt = await applyRemotePullAtomically(remote.workspace, (current) => {
      if (options?.force) {
        if (
          options.expectedLocalUpdatedAt !== undefined &&
          current.updatedAt !== options.expectedLocalUpdatedAt
        ) {
          return false;
        }
        return true;
      }
      return current.updatedAt === 0 || current.updatedAt <= remote.workspace.updatedAt;
    });

    if (!pullAttempt.applied) {
      await mutateSyncSettings((current) =>
        current.githubToken.trim() === token
          ? { ...current, gistId: remote.gistId, lastSyncError: null }
          : current,
      );
      return {
        action: "needs-confirm",
        localUpdatedAt: pullAttempt.workspace.updatedAt,
        remoteUpdatedAt: remote.workspace.updatedAt,
        gistId: remote.gistId,
      };
    }

    await markSynced(token, remote.gistId, remote.workspace.updatedAt);
    return { action: "pulled", workspace: pullAttempt.workspace, gistId: remote.gistId };
  } catch (error) {
    throw await persistSyncError(error, activeToken);
  }
}

/**
 * Runs single-flight, last-write-wins sync against the user's secret GitHub Gist.
 * Refuses to auto-push an untouched (`updatedAt === 0`) or empty workspace, applies remote
 * pulls atomically inside the workspace lock, and preserves `pendingSync` if local edits land mid-push.
 */
export function autoSyncWithGist(options?: GistSyncOptions): Promise<AutoSyncResult> {
  if (inFlightAutoSync) {
    return inFlightAutoSync;
  }

  const promise = withSyncLock(async () => {
    try {
      return await runAutoSync(options);
    } finally {
      if (inFlightAutoSync === promise) {
        inFlightAutoSync = null;
      }
    }
  });

  inFlightAutoSync = promise;
  return promise;
}

/**
 * Manually pushes the local workspace to a secret Gist.
 * Unless `force: true`, returns `{ action: "needs-confirm" }` when the remote Gist has a newer `updatedAt`.
 */
export function pushToGist(options?: ManualGistSyncOptions): Promise<PushToGistResult> {
  return withSyncLock(() => runPushToGist(options));
}

/**
 * Manually pulls the remote secret Gist into local storage.
 * Unless `force: true`, atomically checks current local state and returns `{ action: "needs-confirm" }`
 * when local edits are newer than the remote Gist.
 */
export function pullFromGist(options?: ManualGistSyncOptions): Promise<PullFromGistResult> {
  return withSyncLock(() => runPullFromGist(options));
}
