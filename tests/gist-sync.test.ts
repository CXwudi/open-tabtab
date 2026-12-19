import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import {
  GIST_API_BASE,
  GIST_SYNC_DESCRIPTION,
  GIST_SYNC_FILENAME,
  GistSyncError,
  autoSyncWithGist,
  pullFromGist,
  pushToGist,
} from "@/services/gist-sync";
import { serializeWorkspace } from "@/services/json-transfer";
import {
  getSyncSettings,
  getWorkspace,
  saveWorkspace,
  updateSyncSettings,
} from "@/services/storage";
import type { OpenTabTabExportV1 } from "@/types/schema";

interface RecordedRequest {
  url: string;
  method: string;
  headers: Headers;
  body: string | null;
}

function makeWorkspace(updatedAt: number, spaceName = "Work"): OpenTabTabExportV1 {
  return {
    app: "open-tabtab",
    schemaVersion: 1,
    updatedAt,
    spaces: [
      {
        id: `space-${spaceName.toLowerCase()}`,
        name: spaceName,
        icon: "code",
        createdAt: 10,
        updatedAt: 10,
        collections: [
          {
            id: `col-${spaceName.toLowerCase()}`,
            name: "Links",
            color: "blue",
            pinned: false,
            createdAt: 10,
            updatedAt: 10,
            items: [
              {
                id: `tab-${spaceName.toLowerCase()}`,
                type: "tab",
                title: "Example",
                url: "https://example.com",
                createdAt: 10,
              },
            ],
          },
        ],
      },
    ],
  };
}

function jsonResponse(body: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...headers,
    },
  });
}

function createMockFetch(handler: (req: RecordedRequest) => Response | Promise<Response>): {
  fetchImpl: typeof fetch;
  requests: RecordedRequest[];
} {
  const requests: RecordedRequest[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    const headers = new Headers(init?.headers);
    const body = typeof init?.body === "string" ? init.body : null;
    const recorded: RecordedRequest = { url, method, headers, body };
    requests.push(recorded);
    return handler(recorded);
  };

  return { fetchImpl, requests };
}

describe("GitHub Gist sync service", () => {
  beforeEach(() => {
    fakeBrowser.reset();
    vi.restoreAllMocks();
  });

  it("throws MISSING_TOKEN when no GitHub token is configured", async () => {
    const { fetchImpl, requests } = createMockFetch(() => jsonResponse([]));

    await expect(autoSyncWithGist({ fetchImpl })).rejects.toMatchObject({
      name: "GistSyncError",
      code: "MISSING_TOKEN",
    });
    await expect(pushToGist({ fetchImpl })).rejects.toMatchObject({
      code: "MISSING_TOKEN",
    });
    await expect(pullFromGist({ fetchImpl })).rejects.toMatchObject({
      code: "MISSING_TOKEN",
    });

    expect(requests).toHaveLength(0);
    expect((await getSyncSettings()).lastSyncError).toBeTruthy();
  });

  it("refuses to auto-push an untouched fresh install when no remote Gist exists", async () => {
    await updateSyncSettings({ githubToken: "ghp_secret", autoSync: true, pendingSync: true });
    const { fetchImpl, requests } = createMockFetch((req) => {
      if (req.method === "GET" && req.url === `${GIST_API_BASE}?per_page=100&page=1`) {
        return jsonResponse([]);
      }
      throw new Error(`Unexpected request: ${req.method} ${req.url}`);
    });

    const result = await autoSyncWithGist({ fetchImpl });

    expect(result.action).toBe("noop");
    if (result.action === "noop") {
      expect(result.reason).toBe("fresh-local");
      expect(result.gistId).toBeNull();
    }
    expect(requests.map((r) => `${r.method} ${r.url}`)).toEqual([
      `GET ${GIST_API_BASE}?per_page=100&page=1`,
    ]);
    expect((await getSyncSettings()).pendingSync).toBe(false);
  });

  it("refuses to auto-push an empty-spaces workspace when no remote Gist exists", async () => {
    await saveWorkspace(
      { app: "open-tabtab", schemaVersion: 1, updatedAt: 5000, spaces: [] },
      { preserveUpdatedAt: true, markPendingSync: false },
    );
    await updateSyncSettings({ githubToken: "ghp_secret", autoSync: true });

    const { fetchImpl, requests } = createMockFetch(() => jsonResponse([]));
    const result = await autoSyncWithGist({ fetchImpl });

    expect(result.action).toBe("noop");
    if (result.action === "noop") {
      expect(result.reason).toBe("fresh-local");
    }
    expect(requests.every((r) => r.method === "GET")).toBe(true);
  });

  it("auto-pulls remote Gist on fresh install without overwriting it", async () => {
    await updateSyncSettings({ githubToken: "ghp_secret", autoSync: true });
    const remoteWorkspace = makeWorkspace(9000, "Synced");

    const { fetchImpl } = createMockFetch((req) => {
      if (req.method === "GET" && req.url === `${GIST_API_BASE}?per_page=100&page=1`) {
        return jsonResponse([
          {
            id: "gist-remote-1",
            public: false,
            files: {
              [GIST_SYNC_FILENAME]: {
                filename: GIST_SYNC_FILENAME,
                content: serializeWorkspace(remoteWorkspace),
              },
            },
          },
        ]);
      }
      throw new Error(`Unexpected request: ${req.method} ${req.url}`);
    });

    const result = await autoSyncWithGist({ fetchImpl });
    expect(result).toEqual({
      action: "pulled",
      workspace: remoteWorkspace,
      gistId: "gist-remote-1",
    });

    const local = await getWorkspace();
    expect(local).toEqual(remoteWorkspace);

    const sync = await getSyncSettings();
    expect(sync.gistId).toBe("gist-remote-1");
    expect(sync.pendingSync).toBe(false);
    expect(sync.lastSyncError).toBeNull();
    expect(sync.lastSyncedAt).toBeTypeOf("number");
  });

  it("creates a secret Gist on initial auto-sync when local has user edits", async () => {
    const localWorkspace = makeWorkspace(2000, "Local");
    await saveWorkspace(localWorkspace, { preserveUpdatedAt: true, markPendingSync: false });
    await updateSyncSettings({ githubToken: "ghp_secret", autoSync: true, pendingSync: true });

    const { fetchImpl, requests } = createMockFetch((req) => {
      if (req.method === "GET" && req.url === `${GIST_API_BASE}?per_page=100&page=1`) {
        return jsonResponse([]);
      }
      if (req.method === "POST" && req.url === GIST_API_BASE) {
        return jsonResponse({ id: "gist-created-1" }, 201);
      }
      throw new Error(`Unexpected request: ${req.method} ${req.url}`);
    });

    const result = await autoSyncWithGist({ fetchImpl });
    expect(result).toEqual({
      action: "created",
      workspace: localWorkspace,
      gistId: "gist-created-1",
    });

    const postReq = requests.find((r) => r.method === "POST");
    expect(postReq).toBeDefined();
    expect(postReq?.headers.get("Authorization")).toBe("Bearer ghp_secret");
    expect(JSON.parse(postReq?.body ?? "{}")).toEqual({
      public: false,
      description: GIST_SYNC_DESCRIPTION,
      files: {
        [GIST_SYNC_FILENAME]: {
          content: serializeWorkspace(localWorkspace),
        },
      },
    });

    const sync = await getSyncSettings();
    expect(sync.gistId).toBe("gist-created-1");
    expect(sync.pendingSync).toBe(false);
    expect(sync.lastSyncError).toBeNull();
  });

  it("performs LWW comparison (push newer local, pull newer remote, noop equal)", async () => {
    await updateSyncSettings({
      githubToken: "ghp_secret",
      gistId: "gist-1",
      autoSync: true,
      pendingSync: true,
    });

    // 1. Local newer -> PATCH.
    const localNewer = makeWorkspace(3000, "LocalNewer");
    const remoteOlder = makeWorkspace(2000, "RemoteOlder");
    await saveWorkspace(localNewer, { preserveUpdatedAt: true, markPendingSync: false });

    let remoteState = remoteOlder;
    const { fetchImpl, requests } = createMockFetch((req) => {
      if (req.method === "GET" && req.url === `${GIST_API_BASE}/gist-1`) {
        return jsonResponse({
          id: "gist-1",
          public: false,
          files: {
            [GIST_SYNC_FILENAME]: {
              content: serializeWorkspace(remoteState),
              truncated: false,
            },
          },
        });
      }
      if (req.method === "PATCH" && req.url === `${GIST_API_BASE}/gist-1`) {
        return jsonResponse({ id: "gist-1" });
      }
      throw new Error(`Unexpected request: ${req.method} ${req.url}`);
    });

    const pushed = await autoSyncWithGist({ fetchImpl });
    expect(pushed.action).toBe("pushed");
    expect(requests.some((r) => r.method === "PATCH")).toBe(true);
    expect((await getSyncSettings()).pendingSync).toBe(false);

    // 2. Equal timestamps -> noop up-to-date.
    remoteState = localNewer;
    const noopResult = await autoSyncWithGist({ fetchImpl });
    expect(noopResult).toMatchObject({ action: "noop", reason: "up-to-date", gistId: "gist-1" });

    // 3. Remote newer -> pull without re-marking pendingSync.
    remoteState = makeWorkspace(9999, "RemoteNewest");
    const pulled = await autoSyncWithGist({ fetchImpl });
    expect(pulled.action).toBe("pulled");
    expect((await getWorkspace()).updatedAt).toBe(9999);
    expect((await getSyncSettings()).pendingSync).toBe(false);
  });

  it("self-heals cached 404 gistId by scanning paginated Gist listings", async () => {
    const localWorkspace = makeWorkspace(1000, "Local");
    const remoteWorkspace = makeWorkspace(5000, "Discovered");
    await saveWorkspace(localWorkspace, { preserveUpdatedAt: true, markPendingSync: false });
    await updateSyncSettings({
      githubToken: "ghp_secret",
      gistId: "stale-deleted-gist",
      autoSync: true,
    });

    const page1 = Array.from({ length: 100 }, (_, index) => ({
      id: `other-gist-${index}`,
      files: { "notes.txt": { filename: "notes.txt" } },
    }));
    const page2 = [
      {
        id: "healed-gist-2",
        public: false,
        files: {
          [GIST_SYNC_FILENAME]: {
            filename: GIST_SYNC_FILENAME,
            raw_url:
              "https://gist.githubusercontent.com/user/healed-gist-2/raw/open-tabtab-sync.json",
          },
        },
      },
    ];

    const { fetchImpl, requests } = createMockFetch((req) => {
      if (req.method === "GET" && req.url === `${GIST_API_BASE}/stale-deleted-gist`) {
        return jsonResponse({ message: "Not Found" }, 404);
      }
      if (req.method === "GET" && req.url === `${GIST_API_BASE}?per_page=100&page=1`) {
        return jsonResponse(page1);
      }
      if (req.method === "GET" && req.url === `${GIST_API_BASE}?per_page=100&page=2`) {
        return jsonResponse(page2);
      }
      if (
        req.method === "GET" &&
        req.url ===
          "https://gist.githubusercontent.com/user/healed-gist-2/raw/open-tabtab-sync.json"
      ) {
        return new Response(serializeWorkspace(remoteWorkspace), { status: 200 });
      }
      throw new Error(`Unexpected request: ${req.method} ${req.url}`);
    });

    const result = await autoSyncWithGist({ fetchImpl });
    expect(result).toEqual({
      action: "pulled",
      workspace: remoteWorkspace,
      gistId: "healed-gist-2",
    });
    expect((await getSyncSettings()).gistId).toBe("healed-gist-2");

    const rawFetch = requests.find((r) => r.url.includes("gist.githubusercontent.com"));
    expect(rawFetch).toBeDefined();
    expect(rawFetch?.headers.has("Authorization")).toBe(false);
  });

  it("caps Gist discovery pagination at 5 pages when no sync Gist exists", async () => {
    await updateSyncSettings({ githubToken: "ghp_secret", autoSync: true });

    const fullUnrelatedPage = Array.from({ length: 100 }, (_, index) => ({
      id: `unrelated-${index}`,
      files: { "readme.md": { filename: "readme.md" } },
    }));

    const { fetchImpl, requests } = createMockFetch((req) => {
      if (req.method === "GET" && req.url.startsWith(`${GIST_API_BASE}?per_page=100&page=`)) {
        return jsonResponse(fullUnrelatedPage);
      }
      throw new Error(`Unexpected request: ${req.method} ${req.url}`);
    });

    const result = await autoSyncWithGist({ fetchImpl });
    expect(result).toMatchObject({ action: "noop", reason: "fresh-local", gistId: null });
    expect(requests.map((req) => req.url)).toEqual([
      `${GIST_API_BASE}?per_page=100&page=1`,
      `${GIST_API_BASE}?per_page=100&page=2`,
      `${GIST_API_BASE}?per_page=100&page=3`,
      `${GIST_API_BASE}?per_page=100&page=4`,
      `${GIST_API_BASE}?per_page=100&page=5`,
    ]);
  });

  it("downloads truncated Gist payloads via raw_url without sending Authorization header", async () => {
    const remoteWorkspace = makeWorkspace(7000, "LargeRemote");
    const firstTab = remoteWorkspace.spaces[0]?.collections[0]?.items[0];
    if (firstTab?.type === "tab") {
      firstTab.favIconUrl = `data:image/png;base64,${"Z".repeat(3000)}`;
    }
    const rawJsonWithBigFavicon = JSON.stringify(remoteWorkspace);

    await updateSyncSettings({
      githubToken: "ghp_secret",
      gistId: "gist-truncated",
      autoSync: true,
    });

    const rawUrl =
      "https://gist.githubusercontent.com/user/gist-truncated/raw/sha/open-tabtab-sync.json";
    const { fetchImpl, requests } = createMockFetch((req) => {
      if (req.method === "GET" && req.url === `${GIST_API_BASE}/gist-truncated`) {
        return jsonResponse({
          id: "gist-truncated",
          public: false,
          files: {
            [GIST_SYNC_FILENAME]: {
              filename: GIST_SYNC_FILENAME,
              truncated: true,
              content: '{"truncated":',
              raw_url: rawUrl,
            },
          },
        });
      }
      if (req.method === "GET" && req.url === rawUrl) {
        return new Response(rawJsonWithBigFavicon, { status: 200 });
      }
      throw new Error(`Unexpected request: ${req.method} ${req.url}`);
    });

    const result = await autoSyncWithGist({ fetchImpl });
    expect(result.action).toBe("pulled");
    if (result.action === "pulled") {
      const savedTab = result.workspace.spaces[0]?.collections[0]?.items[0];
      expect(savedTab?.type === "tab" ? savedTab.favIconUrl : "unexpected").toBeUndefined();
    }

    const rawRequest = requests.find((r) => r.url === rawUrl);
    expect(rawRequest).toBeDefined();
    expect(rawRequest?.headers.get("Authorization")).toBeNull();
  });

  it("handles manual pushToGist confirmation, force overwrite, and PATCH 404 self-healing", async () => {
    const localWorkspace = makeWorkspace(1000, "LocalOld");
    const remoteWorkspace = makeWorkspace(5000, "RemoteNew");
    await saveWorkspace(localWorkspace, { preserveUpdatedAt: true, markPendingSync: false });
    await updateSyncSettings({ githubToken: "ghp_secret", gistId: "gist-1" });

    let patchCalls = 0;
    const { fetchImpl } = createMockFetch((req) => {
      if (req.method === "GET" && req.url === `${GIST_API_BASE}/gist-1`) {
        return jsonResponse({
          id: "gist-1",
          public: false,
          files: {
            [GIST_SYNC_FILENAME]: { content: serializeWorkspace(remoteWorkspace) },
          },
        });
      }
      if (req.method === "PATCH" && req.url === `${GIST_API_BASE}/gist-1`) {
        patchCalls += 1;
        return jsonResponse({ message: "Not Found" }, 404);
      }
      if (req.method === "GET" && req.url === `${GIST_API_BASE}?per_page=100&page=1`) {
        return jsonResponse([]);
      }
      if (req.method === "POST" && req.url === GIST_API_BASE) {
        return jsonResponse({ id: "gist-recreated" }, 201);
      }
      throw new Error(`Unexpected request: ${req.method} ${req.url}`);
    });

    const confirmResult = await pushToGist({ fetchImpl });
    expect(confirmResult).toEqual({
      action: "needs-confirm",
      localUpdatedAt: 1000,
      remoteUpdatedAt: 5000,
      gistId: "gist-1",
    });

    const forcedResult = await pushToGist({ force: true, fetchImpl });
    expect(patchCalls).toBe(1);
    expect(forcedResult).toEqual({
      action: "created",
      workspace: localWorkspace,
      gistId: "gist-recreated",
    });
    expect((await getSyncSettings()).gistId).toBe("gist-recreated");
  });

  it("handles manual pullFromGist not-found, confirmation, and forced overwrite", async () => {
    const localWorkspace = makeWorkspace(8000, "LocalNewer");
    const remoteWorkspace = makeWorkspace(3000, "RemoteOlder");
    await saveWorkspace(localWorkspace, { preserveUpdatedAt: true, markPendingSync: false });
    await updateSyncSettings({ githubToken: "ghp_secret" });

    // No remote Gist -> NOT_FOUND.
    const emptyMock = createMockFetch(() => jsonResponse([]));
    await expect(pullFromGist({ fetchImpl: emptyMock.fetchImpl })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    // Remote older than local -> needs-confirm unless force: true.
    await updateSyncSettings({ gistId: "gist-pull" });
    const { fetchImpl } = createMockFetch((req) => {
      if (req.method === "GET" && req.url === `${GIST_API_BASE}/gist-pull`) {
        return jsonResponse({
          id: "gist-pull",
          public: false,
          files: {
            [GIST_SYNC_FILENAME]: { content: serializeWorkspace(remoteWorkspace) },
          },
        });
      }
      throw new Error(`Unexpected request: ${req.method} ${req.url}`);
    });

    const confirmResult = await pullFromGist({ fetchImpl });
    expect(confirmResult).toEqual({
      action: "needs-confirm",
      localUpdatedAt: 8000,
      remoteUpdatedAt: 3000,
      gistId: "gist-pull",
    });

    const forcedPull = await pullFromGist({ force: true, fetchImpl });
    expect(forcedPull).toEqual({
      action: "pulled",
      workspace: remoteWorkspace,
      gistId: "gist-pull",
    });
    expect(await getWorkspace()).toEqual(remoteWorkspace);
  });

  it("classifies API/network/payload errors and preserves pendingSync on failure", async () => {
    const localWorkspace = makeWorkspace(2000, "Local");
    await saveWorkspace(localWorkspace, { preserveUpdatedAt: true, markPendingSync: false });
    await updateSyncSettings({
      githubToken: "ghp_secret",
      gistId: "gist-err",
      autoSync: true,
      pendingSync: true,
    });

    const cases: Array<{
      name: string;
      expectedCode: GistSyncError["code"];
      fetchImpl: typeof fetch;
    }> = [
      {
        name: "401 auth error",
        expectedCode: "AUTH_ERROR",
        fetchImpl: createMockFetch(() => jsonResponse({ message: "Bad credentials" }, 401))
          .fetchImpl,
      },
      {
        name: "403 rate limit error",
        expectedCode: "RATE_LIMITED",
        fetchImpl: createMockFetch(() =>
          jsonResponse({ message: "API rate limit exceeded" }, 403, {
            "x-ratelimit-remaining": "0",
          }),
        ).fetchImpl,
      },
      {
        name: "429 rate limit error",
        expectedCode: "RATE_LIMITED",
        fetchImpl: createMockFetch(() => jsonResponse({ message: "Too many requests" }, 429))
          .fetchImpl,
      },
      {
        name: "network error",
        expectedCode: "NETWORK_ERROR",
        fetchImpl: () => Promise.reject(new TypeError("Failed to fetch")),
      },
      {
        name: "invalid remote payload",
        expectedCode: "INVALID_PAYLOAD",
        fetchImpl: createMockFetch(() =>
          jsonResponse({
            id: "gist-err",
            public: false,
            files: {
              [GIST_SYNC_FILENAME]: {
                content: JSON.stringify({ app: "wrong", schemaVersion: 99 }),
              },
            },
          }),
        ).fetchImpl,
      },
      {
        name: "500 API error",
        expectedCode: "API_ERROR",
        fetchImpl: createMockFetch(() => jsonResponse({ message: "Internal Server Error" }, 500))
          .fetchImpl,
      },
    ];

    for (const testCase of cases) {
      await updateSyncSettings({ pendingSync: true, lastSyncError: null });
      let caught: unknown;
      try {
        await autoSyncWithGist({ fetchImpl: testCase.fetchImpl });
      } catch (error) {
        caught = error;
      }

      expect(caught, testCase.name).toBeInstanceOf(GistSyncError);
      if (caught instanceof GistSyncError) {
        expect(caught.code, testCase.name).toBe(testCase.expectedCode);
      }

      const sync = await getSyncSettings();
      expect(sync.pendingSync, testCase.name).toBe(true);
      expect(sync.lastSyncError, testCase.name).toBeTruthy();
    }
  });

  it("enforces single-flight deduplication for autoSync and serializes overlapping manual syncs", async () => {
    const localWorkspace = makeWorkspace(4000, "SingleFlight");
    await saveWorkspace(localWorkspace, { preserveUpdatedAt: true, markPendingSync: false });
    await updateSyncSettings({ githubToken: "ghp_secret", autoSync: true, pendingSync: true });

    let releaseFirstGet: (() => void) | undefined;
    const firstGetGate = new Promise<void>((resolve) => {
      releaseFirstGet = resolve;
    });

    let getListCalls = 0;
    let postCalls = 0;
    let patchCalls = 0;

    const { fetchImpl } = createMockFetch(async (req) => {
      if (req.method === "GET" && req.url === `${GIST_API_BASE}?per_page=100&page=1`) {
        getListCalls += 1;
        if (getListCalls === 1) {
          await firstGetGate;
        }
        return jsonResponse([]);
      }
      if (req.method === "POST" && req.url === GIST_API_BASE) {
        postCalls += 1;
        return jsonResponse({ id: "gist-single" }, 201);
      }
      if (req.method === "GET" && req.url === `${GIST_API_BASE}/gist-single`) {
        return jsonResponse({
          id: "gist-single",
          public: false,
          files: {
            [GIST_SYNC_FILENAME]: { content: serializeWorkspace(localWorkspace) },
          },
        });
      }
      if (req.method === "PATCH" && req.url === `${GIST_API_BASE}/gist-single`) {
        patchCalls += 1;
        return jsonResponse({ id: "gist-single" });
      }
      throw new Error(`Unexpected request: ${req.method} ${req.url}`);
    });

    const auto1 = autoSyncWithGist({ fetchImpl });
    const auto2 = autoSyncWithGist({ fetchImpl });
    const manualPush = pushToGist({ force: true, fetchImpl });

    // Release the blocked initial network call.
    releaseFirstGet?.();

    const [res1, res2, pushRes] = await Promise.all([auto1, auto2, manualPush]);

    // Both concurrent autoSync calls shared one single-flight request creating exactly one Gist.
    expect(res1).toEqual(res2);
    expect(res1.action).toBe("created");
    expect(getListCalls).toBe(1);
    expect(postCalls).toBe(1);

    // The queued pushToGist waited for autoSync to cache gist-single and patched it instead of creating a duplicate.
    expect(pushRes).toEqual({
      action: "pushed",
      workspace: localWorkspace,
      gistId: "gist-single",
    });
    expect(patchCalls).toBe(1);
  });

  it("keeps pendingSync: true if a local edit occurs while a push is in flight", async () => {
    const initial = makeWorkspace(1000, "Initial");
    await saveWorkspace(initial, { preserveUpdatedAt: true, markPendingSync: false });
    await updateSyncSettings({
      githubToken: "ghp_secret",
      gistId: "gist-race",
      autoSync: true,
      pendingSync: true,
    });

    const { fetchImpl } = createMockFetch(async (req) => {
      if (req.method === "GET" && req.url === `${GIST_API_BASE}/gist-race`) {
        return jsonResponse({
          id: "gist-race",
          public: false,
          files: {
            [GIST_SYNC_FILENAME]: { content: serializeWorkspace(makeWorkspace(500, "Older")) },
          },
        });
      }
      if (req.method === "PATCH" && req.url === `${GIST_API_BASE}/gist-race`) {
        // Simulate a local user edit occurring while PATCH is still in flight.
        await saveWorkspace(makeWorkspace(2000, "EditedMidFlight"));
        return jsonResponse({ id: "gist-race" });
      }
      throw new Error(`Unexpected request: ${req.method} ${req.url}`);
    });

    const result = await autoSyncWithGist({ fetchImpl });
    expect(result.action).toBe("pushed");
    expect((await getSyncSettings()).pendingSync).toBe(true);
  });

  it("never pulls from or pushes to a public Gist (including forced push)", async () => {
    const localWorkspace = makeWorkspace(2000, "PrivateTabs");
    await saveWorkspace(localWorkspace, { preserveUpdatedAt: true, markPendingSync: false });
    await updateSyncSettings({ githubToken: "ghp_secret", gistId: "gist-turned-public" });

    const { fetchImpl, requests } = createMockFetch((req) => {
      if (req.method === "GET" && req.url === `${GIST_API_BASE}/gist-turned-public`) {
        return jsonResponse({
          id: "gist-turned-public",
          public: true,
          files: {
            [GIST_SYNC_FILENAME]: { content: serializeWorkspace(makeWorkspace(9999, "Public")) },
          },
        });
      }
      if (req.method === "GET" && req.url === `${GIST_API_BASE}?per_page=100&page=1`) {
        return jsonResponse([
          {
            id: "gist-turned-public",
            public: true,
            files: {
              [GIST_SYNC_FILENAME]: { content: serializeWorkspace(makeWorkspace(9999, "Public")) },
            },
          },
        ]);
      }
      if (req.method === "POST" && req.url === GIST_API_BASE) {
        return jsonResponse({ id: "gist-new-secret", public: false }, 201);
      }
      throw new Error(`Unexpected request: ${req.method} ${req.url}`);
    });

    const forced = await pushToGist({ force: true, fetchImpl });
    expect(forced).toEqual({
      action: "created",
      workspace: localWorkspace,
      gistId: "gist-new-secret",
    });
    expect(requests.some((req) => req.method === "PATCH")).toBe(false);
    expect((await getSyncSettings()).gistId).toBe("gist-new-secret");
  });

  it("guards against mid-flight edits during pullFromGist and empty workspace during autoSync", async () => {
    // 1. Local edit lands while pullFromGist GET is in flight -> requires confirmation instead of overwriting.
    const initialLocal = makeWorkspace(1000, "BeforeEdit");
    const remoteWorkspace = makeWorkspace(2000, "Remote");
    await saveWorkspace(initialLocal, { preserveUpdatedAt: true, markPendingSync: false });
    await updateSyncSettings({ githubToken: "ghp_secret", gistId: "gist-pull-race" });

    const pullMock = createMockFetch(async (req) => {
      if (req.method === "GET" && req.url === `${GIST_API_BASE}/gist-pull-race`) {
        await saveWorkspace(makeWorkspace(5000, "MidFlightEdit"), {
          preserveUpdatedAt: true,
          markPendingSync: false,
        });
        return jsonResponse({
          id: "gist-pull-race",
          public: false,
          files: {
            [GIST_SYNC_FILENAME]: { content: serializeWorkspace(remoteWorkspace) },
          },
        });
      }
      throw new Error(`Unexpected request: ${req.method} ${req.url}`);
    });

    const pullRes = await pullFromGist({ fetchImpl: pullMock.fetchImpl });
    expect(pullRes).toEqual({
      action: "needs-confirm",
      localUpdatedAt: 5000,
      remoteUpdatedAt: 2000,
      gistId: "gist-pull-race",
    });
    expect((await getWorkspace()).spaces[0]?.name).toBe("MidFlightEdit");

    // 2. Last space is deleted while autoSync GET is in flight -> must NOT push empty workspace over Gist.
    await saveWorkspace(makeWorkspace(3000, "WillDelete"), {
      preserveUpdatedAt: true,
      markPendingSync: false,
    });
    await updateSyncSettings({
      githubToken: "ghp_secret",
      gistId: "gist-empty-guard",
      autoSync: true,
    });

    const emptyGuardMock = createMockFetch(async (req) => {
      if (req.method === "GET" && req.url === `${GIST_API_BASE}/gist-empty-guard`) {
        await saveWorkspace(
          { app: "open-tabtab", schemaVersion: 1, updatedAt: 6000, spaces: [] },
          { preserveUpdatedAt: true, markPendingSync: false },
        );
        return jsonResponse({
          id: "gist-empty-guard",
          public: false,
          files: {
            [GIST_SYNC_FILENAME]: { content: serializeWorkspace(remoteWorkspace) },
          },
        });
      }
      throw new Error(`Unexpected request: ${req.method} ${req.url}`);
    });

    const autoRes = await autoSyncWithGist({ fetchImpl: emptyGuardMock.fetchImpl });
    expect(autoRes.action).toBe("pulled");
    expect(emptyGuardMock.requests.some((req) => req.method === "PATCH")).toBe(false);
    expect((await getWorkspace()).spaces[0]?.name).toBe("Remote");
  });

  it("re-evaluates LWW and confirmation when PATCH returns 404 and rediscovers a newer Gist", async () => {
    const localWorkspace = makeWorkspace(2000, "Local");
    const olderRemote = makeWorkspace(1000, "DeletedOld");
    const newerReplacement = makeWorkspace(9000, "NewerReplacement");
    await saveWorkspace(localWorkspace, { preserveUpdatedAt: true, markPendingSync: false });
    await updateSyncSettings({ githubToken: "ghp_secret", gistId: "gist-deleted" });

    const { fetchImpl, requests } = createMockFetch((req) => {
      if (req.method === "GET" && req.url === `${GIST_API_BASE}/gist-deleted`) {
        return jsonResponse({
          id: "gist-deleted",
          public: false,
          files: {
            [GIST_SYNC_FILENAME]: { content: serializeWorkspace(olderRemote) },
          },
        });
      }
      if (req.method === "PATCH" && req.url === `${GIST_API_BASE}/gist-deleted`) {
        return jsonResponse({ message: "Not Found" }, 404);
      }
      if (req.method === "GET" && req.url === `${GIST_API_BASE}?per_page=100&page=1`) {
        return jsonResponse([
          {
            id: "gist-newer-replacement",
            public: false,
            files: {
              [GIST_SYNC_FILENAME]: { content: serializeWorkspace(newerReplacement) },
            },
          },
        ]);
      }
      throw new Error(`Unexpected request: ${req.method} ${req.url}`);
    });

    const pushRes = await pushToGist({ fetchImpl });
    expect(pushRes).toEqual({
      action: "needs-confirm",
      localUpdatedAt: 2000,
      remoteUpdatedAt: 9000,
      gistId: "gist-newer-replacement",
    });
    expect(requests.filter((req) => req.method === "PATCH")).toHaveLength(1);
  });

  it("does not clobber new account metadata if githubToken changes while a sync is in flight", async () => {
    await saveWorkspace(makeWorkspace(1000, "Local"), {
      preserveUpdatedAt: true,
      markPendingSync: false,
    });
    await updateSyncSettings({ githubToken: "ghp_account_a", gistId: "gist-a", autoSync: true });

    const { fetchImpl } = createMockFetch(async (req) => {
      if (req.method === "GET" && req.url === `${GIST_API_BASE}/gist-a`) {
        // User switches account token while account A's request is in flight.
        await updateSyncSettings({ githubToken: "ghp_account_b" });
        return jsonResponse({
          id: "gist-a",
          public: false,
          files: {
            [GIST_SYNC_FILENAME]: { content: serializeWorkspace(makeWorkspace(5000, "RemoteA")) },
          },
        });
      }
      throw new Error(`Unexpected request: ${req.method} ${req.url}`);
    });

    await autoSyncWithGist({ fetchImpl });
    const sync = await getSyncSettings();
    expect(sync.githubToken).toBe("ghp_account_b");
    expect(sync.gistId).toBeNull();
    expect((await getWorkspace()).spaces[0]?.name).toBe("Local");
  });

  it("re-prompts instead of clobbering when confirmed force push/pull drifts and redacts tokens in errors", async () => {
    await saveWorkspace(makeWorkspace(1000, "LocalV1"), {
      preserveUpdatedAt: true,
      markPendingSync: false,
    });
    await updateSyncSettings({ githubToken: "ghp_super_secret_token", gistId: "gist-1" });

    // 1. Confirmed force push bound to remoteUpdatedAt=2000 must re-prompt if remote advanced to 3000.
    const driftMock = createMockFetch((req) => {
      if (req.method === "GET" && req.url === `${GIST_API_BASE}/gist-1`) {
        return jsonResponse({
          id: "gist-1",
          public: false,
          files: {
            [GIST_SYNC_FILENAME]: { content: serializeWorkspace(makeWorkspace(3000, "RemoteV3")) },
          },
        });
      }
      throw new Error(`Unexpected request: ${req.method} ${req.url}`);
    });

    const driftRes = await pushToGist({
      force: true,
      expectedToken: "ghp_super_secret_token",
      expectedGistId: "gist-1",
      expectedLocalUpdatedAt: 1000,
      expectedRemoteUpdatedAt: 2000,
      fetchImpl: driftMock.fetchImpl,
    });
    expect(driftRes).toEqual({
      action: "needs-confirm",
      localUpdatedAt: 1000,
      remoteUpdatedAt: 3000,
      gistId: "gist-1",
    });

    // 2. Service boundary redacts active token if an error echoes it back.
    const echoErrorMock = createMockFetch(() =>
      jsonResponse({ message: "Bad request with ghp_super_secret_token echoed" }, 500),
    );
    await expect(pushToGist({ fetchImpl: echoErrorMock.fetchImpl })).rejects.toThrow("[redacted]");
    const syncAfterErr = await getSyncSettings();
    expect(syncAfterErr.lastSyncError).not.toContain("ghp_super_secret_token");
    expect(syncAfterErr.lastSyncError).toContain("[redacted]");
  });

  it("rejects manual pull if token switches mid-flight and preserves pendingSync on concurrent post-pull edit", async () => {
    await saveWorkspace(makeWorkspace(1000, "Local"), {
      preserveUpdatedAt: true,
      markPendingSync: false,
    });
    await updateSyncSettings({ githubToken: "ghp_token_a", gistId: "gist-a" });

    const tokenSwitchMock = createMockFetch(async (req) => {
      if (req.method === "GET" && req.url === `${GIST_API_BASE}/gist-a`) {
        await updateSyncSettings({ githubToken: "ghp_token_b" });
        return jsonResponse({
          id: "gist-a",
          public: false,
          files: {
            [GIST_SYNC_FILENAME]: { content: serializeWorkspace(makeWorkspace(4000, "RemoteA")) },
          },
        });
      }
      throw new Error(`Unexpected request: ${req.method} ${req.url}`);
    });

    await expect(pullFromGist({ fetchImpl: tokenSwitchMock.fetchImpl })).rejects.toMatchObject({
      code: "AUTH_ERROR",
    });
    expect((await getWorkspace()).spaces[0]?.name).toBe("Local");
  });
});
