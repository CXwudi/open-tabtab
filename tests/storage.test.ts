import { beforeEach, describe, expect, it, vi } from "vitest";
import { browser } from "wxt/browser";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { moveArrayItem } from "@/hooks/useWorkspace";
import {
  JsonTransferError,
  exportWorkspaceJson,
  getExportFilename,
  importWorkspaceJson,
  mergeWorkspaces,
  parseWorkspaceImport,
  serializeWorkspace,
} from "@/services/json-transfer";
import {
  getSettings,
  getSyncSettings,
  getWorkspace,
  mutateSettings,
  mutateWorkspace,
  saveSettings,
  saveSyncSettings,
  saveWorkspace,
  subscribeSettings,
  subscribeSyncSettings,
  subscribeWorkspace,
  updateSettings,
  updateSyncSettings,
} from "@/services/storage";
import {
  DEFAULT_SYNC_SETTINGS,
  DEFAULT_USER_SETTINGS,
  type OpenTabTabExportV1,
  STORAGE_KEYS,
} from "@/types/schema";

function makeSampleWorkspace(overrides?: Partial<OpenTabTabExportV1>): OpenTabTabExportV1 {
  return {
    app: "open-tabtab",
    schemaVersion: 1,
    updatedAt: 1000,
    spaces: [
      {
        id: "space-a",
        name: "Work",
        icon: "code",
        createdAt: 100,
        updatedAt: 100,
        collections: [
          {
            id: "col-a",
            name: "Frontend",
            color: "blue",
            pinned: false,
            createdAt: 100,
            updatedAt: 100,
            items: [
              {
                id: "item-tab-a",
                type: "tab",
                title: "Docs",
                url: "https://example.com/docs",
                favIconUrl: "https://example.com/favicon.ico",
                createdAt: 100,
              },
              {
                id: "item-note-a",
                type: "note",
                title: "Notes",
                content: "Remember **tests**",
                createdAt: 100,
                updatedAt: 100,
              },
            ],
          },
        ],
      },
    ],
    ...overrides,
  };
}

describe("Storage service", () => {
  beforeEach(() => {
    fakeBrowser.reset();
    vi.restoreAllMocks();
  });

  it("lazily initializes a default workspace with updatedAt: 0 without marking pendingSync", async () => {
    await updateSyncSettings({ autoSync: true, githubToken: "ghp_test_token" });

    const first = await getWorkspace();
    const second = await getWorkspace();

    expect(first.updatedAt).toBe(0);
    expect(first.spaces).toHaveLength(1);
    expect(first.spaces[0]?.name).toBe("My Space");
    expect(second.spaces[0]?.id).toBe(first.spaces[0]?.id);

    const sync = await getSyncSettings();
    expect(sync.pendingSync).toBe(false);
  });

  it("falls back safely when stored workspace or settings are corrupted", async () => {
    await browser.storage.local.set({
      [STORAGE_KEYS.WORKSPACE]: { app: "corrupt" },
      [STORAGE_KEYS.SETTINGS]: { theme: "invalid-theme" },
      [STORAGE_KEYS.SYNC]: { lastSyncedAt: -5 },
    });

    const workspace = await getWorkspace();
    expect(workspace.app).toBe("open-tabtab");
    expect(workspace.updatedAt).toBe(0);

    expect(await getSettings()).toEqual(DEFAULT_USER_SETTINGS);
    expect(await getSyncSettings()).toEqual(DEFAULT_SYNC_SETTINGS);
  });

  it("sanitizes oversized favicons, bumps updatedAt monotonically, and marks pendingSync", async () => {
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(5000);
    await updateSyncSettings({ autoSync: true, githubToken: "ghp_token" });

    const workspace = makeSampleWorkspace({ updatedAt: 0 });
    const firstTab = workspace.spaces[0]?.collections[0]?.items[0];
    if (firstTab?.type === "tab") {
      firstTab.favIconUrl = `data:image/png;base64,${"X".repeat(3000)}`;
    }

    const saved1 = await saveWorkspace(workspace);
    expect(saved1.updatedAt).toBe(5000);
    const savedTab = saved1.spaces[0]?.collections[0]?.items[0];
    expect(savedTab?.type === "tab" ? savedTab.favIconUrl : "unexpected").toBeUndefined();

    // Saving again within the same millisecond must strictly increase updatedAt.
    const saved2 = await saveWorkspace(saved1);
    expect(saved2.updatedAt).toBe(5001);

    const sync = await getSyncSettings();
    expect(sync.pendingSync).toBe(true);

    nowSpy.mockRestore();
  });

  it("respects preserveUpdatedAt and markPendingSync: false for remote pulls", async () => {
    await updateSyncSettings({ autoSync: true, githubToken: "ghp_token", pendingSync: false });

    const remote = makeSampleWorkspace({ updatedAt: 424242 });
    const saved = await saveWorkspace(remote, {
      preserveUpdatedAt: true,
      markPendingSync: false,
    });

    expect(saved.updatedAt).toBe(424242);
    expect((await getSyncSettings()).pendingSync).toBe(false);
  });

  it("does not set pendingSync when autoSync is disabled or token is blank", async () => {
    await updateSyncSettings({ autoSync: false, githubToken: "ghp_token" });
    await saveWorkspace(makeSampleWorkspace());
    expect((await getSyncSettings()).pendingSync).toBe(false);

    await updateSyncSettings({ autoSync: true, githubToken: "   " });
    await saveWorkspace(makeSampleWorkspace());
    expect((await getSyncSettings()).pendingSync).toBe(false);
  });

  it("serializes concurrent mutateWorkspace calls without losing updates", async () => {
    await saveWorkspace(makeSampleWorkspace({ spaces: [] }), {
      preserveUpdatedAt: true,
      markPendingSync: false,
    });

    await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        mutateWorkspace((current) => ({
          ...current,
          spaces: [
            ...current.spaces,
            {
              id: `space-${index}`,
              name: `Space ${index}`,
              icon: "compass",
              createdAt: index,
              updatedAt: index,
              collections: [],
            },
          ],
        })),
      ),
    );

    const finalWorkspace = await getWorkspace();
    expect(finalWorkspace.spaces).toHaveLength(10);
    expect(finalWorkspace.spaces.map((space) => space.id)).toEqual(
      Array.from({ length: 10 }, (_, index) => `space-${index}`),
    );
  });

  it("skips persistence and updatedAt bumps when mutateWorkspace returns the same reference", async () => {
    const initial = await getWorkspace();
    expect(initial.updatedAt).toBe(0);

    const result = await mutateWorkspace((current) => current);
    expect(result.updatedAt).toBe(0);
    expect((await getWorkspace()).updatedAt).toBe(0);
  });

  it("persists and serializes UserSettings and SyncSettings updates", async () => {
    const savedSettings = await saveSettings({
      ...DEFAULT_USER_SETTINGS,
      theme: "dark",
    });
    expect(savedSettings.theme).toBe("dark");

    await Promise.all([
      mutateSettings((current) => ({
        ...current,
        collapsedCollectionIds: [...current.collapsedCollectionIds, "col-1"],
      })),
      mutateSettings((current) => ({
        ...current,
        collapsedCollectionIds: [...current.collapsedCollectionIds, "col-2"],
      })),
    ]);

    const mergedSettings = await updateSettings({ cardDensity: "compact" });
    expect(mergedSettings.theme).toBe("dark");
    expect(mergedSettings.cardDensity).toBe("compact");
    expect(mergedSettings.collapsedCollectionIds).toEqual(["col-1", "col-2"]);

    const savedSync = await saveSyncSettings({
      ...DEFAULT_SYNC_SETTINGS,
      githubToken: "ghp_123",
      autoSync: true,
    });
    expect(savedSync.autoSync).toBe(true);
    expect((await getSyncSettings()).githubToken).toBe("ghp_123");
  });

  it("clears cached gistId and sync status metadata when githubToken changes", async () => {
    await updateSyncSettings({
      githubToken: "ghp_account_a",
      gistId: "gist-account-a",
      lastSyncedAt: 12345,
      lastSyncError: "old error",
      autoSync: true,
    });

    const switched = await updateSyncSettings({ githubToken: "ghp_account_b" });
    expect(switched.githubToken).toBe("ghp_account_b");
    expect(switched.gistId).toBeNull();
    expect(switched.lastSyncedAt).toBeNull();
    expect(switched.lastSyncError).toBeNull();
    expect(switched.autoSync).toBe(true);
  });

  it("uses navigator.locks for cross-context storage serialization when available", async () => {
    const requestedLocks: string[] = [];
    const mockLockManager = {
      request: vi.fn(async (name: string, callback: () => Promise<unknown>) => {
        requestedLocks.push(name);
        return callback();
      }),
    };
    const originalLocks = Object.getOwnPropertyDescriptor(globalThis.navigator, "locks");
    Object.defineProperty(globalThis.navigator, "locks", {
      configurable: true,
      value: mockLockManager,
    });

    try {
      await saveWorkspace(makeSampleWorkspace());
      expect(requestedLocks).toContain(`open-tabtab:storage:${STORAGE_KEYS.WORKSPACE}`);
      expect(requestedLocks).toContain(`open-tabtab:storage:${STORAGE_KEYS.SYNC}`);
    } finally {
      if (originalLocks) {
        Object.defineProperty(globalThis.navigator, "locks", originalLocks);
      } else {
        Object.defineProperty(globalThis.navigator, "locks", {
          configurable: true,
          value: undefined,
        });
      }
    }
  });

  it("delivers reactive storage subscriptions and stops after unsubscribe", async () => {
    const workspaceEvents: OpenTabTabExportV1[] = [];
    const settingsThemes: string[] = [];
    const syncAutoFlags: boolean[] = [];

    const unsubWorkspace = subscribeWorkspace((next) => workspaceEvents.push(next));
    const unsubSettings = subscribeSettings((next) => settingsThemes.push(next.theme));
    const unsubSync = subscribeSyncSettings((next) => syncAutoFlags.push(next.autoSync));

    await saveWorkspace(makeSampleWorkspace());
    await updateSettings({ theme: "dark" });
    await updateSyncSettings({ autoSync: true });

    // Invalid external writes should be ignored gracefully without throwing.
    await browser.storage.local.set({ [STORAGE_KEYS.WORKSPACE]: { broken: true } });

    // Non-local storage area updates should be ignored by local subscriptions.
    await browser.storage.sync.set({
      [STORAGE_KEYS.WORKSPACE]: makeSampleWorkspace(),
      [STORAGE_KEYS.SETTINGS]: { ...DEFAULT_USER_SETTINGS, theme: "light" },
      [STORAGE_KEYS.SYNC]: { ...DEFAULT_SYNC_SETTINGS, autoSync: false },
    });

    expect(workspaceEvents).toHaveLength(1);
    expect(settingsThemes).toEqual(["dark"]);
    expect(syncAutoFlags).toEqual([true]);

    unsubWorkspace();
    unsubSettings();
    unsubSync();

    await saveWorkspace(makeSampleWorkspace());
    await updateSettings({ theme: "light" });
    await updateSyncSettings({ autoSync: false });

    expect(workspaceEvents).toHaveLength(1);
    expect(settingsThemes).toEqual(["dark"]);
    expect(syncAutoFlags).toEqual([true]);
  });
});

describe("JSON transfer service", () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it("formats backup filenames and serializes sanitized 2-space JSON", async () => {
    expect(getExportFilename(new Date(2026, 4, 9))).toBe("open-tabtab-backup-2026-05-09.json");

    const workspace = makeSampleWorkspace();
    const firstTab = workspace.spaces[0]?.collections[0]?.items[0];
    if (firstTab?.type === "tab") {
      firstTab.favIconUrl = "javascript:alert(1)";
    }

    const serialized = serializeWorkspace(workspace);
    expect(serialized).toContain('\n  "app": "open-tabtab"');
    expect(serialized).not.toContain("javascript:");

    await saveWorkspace(workspace, { preserveUpdatedAt: true, markPendingSync: false });
    const exported = await exportWorkspaceJson(new Date(2026, 11, 19));
    expect(exported.filename).toBe("open-tabtab-backup-2026-12-19.json");
    expect(parseWorkspaceImport(exported.content)).toEqual(
      parseWorkspaceImport(serializeWorkspace(workspace)),
    );
  });

  it("throws clear JsonTransferError on malformed JSON or invalid v1 schema", () => {
    expect(() => parseWorkspaceImport("{not valid json")).toThrowError(JsonTransferError);
    try {
      parseWorkspaceImport("{not valid json");
      expect.unreachable("Expected parseWorkspaceImport to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(JsonTransferError);
      if (error instanceof JsonTransferError) {
        expect(error.code).toBe("INVALID_JSON");
      }
    }

    const invalidSchemaJson = JSON.stringify({
      app: "open-tabtab",
      schemaVersion: 2,
      updatedAt: 100,
      spaces: [],
    });
    expect(() => parseWorkspaceImport(invalidSchemaJson)).toThrowError(JsonTransferError);
    try {
      parseWorkspaceImport(invalidSchemaJson);
      expect.unreachable("Expected parseWorkspaceImport to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(JsonTransferError);
      if (error instanceof JsonTransferError) {
        expect(error.code).toBe("INVALID_SCHEMA");
      }
    }

    const dangerousTabJson = JSON.stringify({
      app: "open-tabtab",
      schemaVersion: 1,
      updatedAt: 100,
      spaces: [
        {
          id: "s1",
          name: "Bad",
          icon: "compass",
          createdAt: 1,
          updatedAt: 1,
          collections: [
            {
              id: "c1",
              name: "Col",
              pinned: false,
              createdAt: 1,
              updatedAt: 1,
              items: [
                {
                  id: "t1",
                  type: "tab",
                  title: "XSS",
                  url: "javascript:alert(1)",
                  createdAt: 1,
                },
              ],
            },
          ],
        },
      ],
    });
    expect(() => parseWorkspaceImport(dangerousTabJson)).toThrowError(JsonTransferError);
  });

  it("replaces an untouched empty starter workspace cleanly on merge", () => {
    const fresh: OpenTabTabExportV1 = {
      app: "open-tabtab",
      schemaVersion: 1,
      updatedAt: 0,
      spaces: [
        {
          id: "starter-space",
          name: "My Space",
          icon: "compass",
          createdAt: 0,
          updatedAt: 0,
          collections: [],
        },
      ],
    };
    const incoming = makeSampleWorkspace();

    const merged = mergeWorkspaces(fresh, incoming);
    expect(merged.spaces).toHaveLength(1);
    expect(merged.spaces[0]?.id).toBe("space-a");
    expect(merged.spaces[0]?.name).toBe("Work");

    // Merging an empty backup into a fresh install keeps the starter space.
    const mergedEmpty = mergeWorkspaces(fresh, makeSampleWorkspace({ spaces: [] }));
    expect(mergedEmpty.spaces).toHaveLength(1);
    expect(mergedEmpty.spaces[0]?.id).toBe("starter-space");
  });

  it("regenerates colliding IDs across current and duplicate incoming entities during merge", () => {
    const current = makeSampleWorkspace();
    const incoming: OpenTabTabExportV1 = {
      app: "open-tabtab",
      schemaVersion: 1,
      updatedAt: 2000,
      spaces: [
        // Collides with current IDs.
        {
          id: "space-a",
          name: "Imported Work",
          icon: "sparkles",
          createdAt: 200,
          updatedAt: 200,
          collections: [
            {
              id: "col-a",
              name: "Imported Col",
              pinned: true,
              createdAt: 200,
              updatedAt: 200,
              items: [
                {
                  id: "item-tab-a",
                  type: "tab",
                  title: "Imported Tab",
                  url: "https://example.org",
                  createdAt: 200,
                },
                // Duplicate ID within incoming itself.
                {
                  id: "dup-in-incoming",
                  type: "note",
                  title: "Note 1",
                  content: "A",
                  createdAt: 200,
                  updatedAt: 200,
                },
                {
                  id: "dup-in-incoming",
                  type: "note",
                  title: "Note 2",
                  content: "B",
                  createdAt: 200,
                  updatedAt: 200,
                },
              ],
            },
          ],
        },
      ],
    };

    const merged = mergeWorkspaces(current, incoming);
    expect(merged.spaces).toHaveLength(2);
    expect(merged.spaces[0]?.name).toBe("Work");
    expect(merged.spaces[1]?.name).toBe("Imported Work");

    // Collect every ID in the merged tree and assert global uniqueness.
    const allIds: string[] = [];
    for (const space of merged.spaces) {
      allIds.push(space.id);
      for (const collection of space.collections) {
        allIds.push(collection.id);
        for (const item of collection.items) {
          allIds.push(item.id);
        }
      }
    }
    expect(new Set(allIds).size).toBe(allIds.length);

    // Original inputs must remain unmutated.
    expect(incoming.spaces[0]?.id).toBe("space-a");
    expect(current.spaces).toHaveLength(1);
  });

  it("imports workspaces in replace and merge modes, bumping updatedAt and marking pendingSync", async () => {
    await updateSyncSettings({ autoSync: true, githubToken: "ghp_token" });
    const existing = await saveWorkspace(makeSampleWorkspace({ updatedAt: 1000 }), {
      preserveUpdatedAt: true,
      markPendingSync: false,
    });

    const incoming = makeSampleWorkspace({
      updatedAt: 500,
      spaces: [
        {
          id: "space-b",
          name: "Personal",
          icon: "home",
          createdAt: 500,
          updatedAt: 500,
          collections: [],
        },
      ],
    });

    const merged = await importWorkspaceJson(serializeWorkspace(incoming), "merge");
    expect(merged.spaces.map((space) => space.name)).toEqual(["Work", "Personal"]);
    expect(merged.updatedAt).toBeGreaterThan(existing.updatedAt);
    expect((await getSyncSettings()).pendingSync).toBe(true);

    await updateSyncSettings({ pendingSync: false });
    const replaced = await importWorkspaceJson(serializeWorkspace(incoming), "replace");
    expect(replaced.spaces.map((space) => space.name)).toEqual(["Personal"]);
    expect(replaced.updatedAt).toBeGreaterThan(merged.updatedAt);
    expect((await getSyncSettings()).pendingSync).toBe(true);

    // Replace import also deduplicates colliding IDs within the imported file.
    const duplicateReplaceJson = JSON.stringify({
      app: "open-tabtab",
      schemaVersion: 1,
      updatedAt: 700,
      spaces: [
        {
          id: "space-dup",
          name: "Imported",
          icon: "compass",
          createdAt: 1,
          updatedAt: 1,
          collections: [
            {
              id: "col-dup",
              name: "Notes",
              pinned: false,
              createdAt: 1,
              updatedAt: 1,
              items: [
                {
                  id: "same-note",
                  type: "note",
                  title: "First",
                  content: "1",
                  createdAt: 1,
                  updatedAt: 1,
                },
                {
                  id: "same-note",
                  type: "note",
                  title: "Second",
                  content: "2",
                  createdAt: 1,
                  updatedAt: 1,
                },
              ],
            },
          ],
        },
      ],
    });
    const replacedWithUniqueIds = await importWorkspaceJson(duplicateReplaceJson, "replace");
    const importedItems = replacedWithUniqueIds.spaces[0]?.collections[0]?.items ?? [];
    expect(importedItems).toHaveLength(2);
    expect(new Set(importedItems.map((item) => item.id)).size).toBe(2);
  });

  it("reorders arrays cleanly with moveArrayItem()", () => {
    expect(moveArrayItem(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
    expect(moveArrayItem(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
    expect(moveArrayItem(["a", "b", "c"], 1, 1)).toEqual(["a", "b", "c"]);
    expect(moveArrayItem(["a", "b", "c"], -1, 2)).toEqual(["a", "b", "c"]);
  });
});
