import { browser } from "wxt/browser";
import {
  DEFAULT_SYNC_SETTINGS,
  DEFAULT_USER_SETTINGS,
  STORAGE_KEYS,
  type OpenTabTabExportV1,
  type SyncSettings,
  type UserSettings,
  createDefaultWorkspace,
  openTabTabExportV1Schema,
  sanitizeWorkspaceFavicons,
  syncSettingsSchema,
  userSettingsSchema,
} from "@/types/schema";

export interface SaveWorkspaceOptions {
  preserveUpdatedAt?: boolean;
  markPendingSync?: boolean;
}

type StorageChangeListener = Parameters<typeof browser.storage.onChanged.addListener>[0];

const keyQueues = new Map<string, Promise<void>>();

function withLocalKeyQueue<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = keyQueues.get(key) ?? Promise.resolve();
  const resultPromise = previous.then(task);
  const settled = resultPromise.then(
    () => undefined,
    () => undefined,
  );
  const cleanup = settled.then(() => {
    if (keyQueues.get(key) === cleanup) {
      keyQueues.delete(key);
    }
  });
  keyQueues.set(key, cleanup);
  return resultPromise;
}

/**
 * Serializes read-modify-write operations for a storage key across all extension pages
 * and the MV3 background service worker via Web Locks (`navigator.locks`), falling back
 * to an in-process queue in non-browser environments.
 *
 * Lock ordering invariant: callers holding `WORKSPACE` may acquire `SYNC`, never the reverse.
 */
function withKeyLock<T>(key: string, task: () => Promise<T>): Promise<T> {
  const lockManager = globalThis.navigator?.locks;
  if (typeof lockManager?.request === "function") {
    return lockManager.request(`open-tabtab:storage:${key}`, () => task());
  }
  return withLocalKeyQueue(key, task);
}

function cloneDefaultUserSettings(): UserSettings {
  return {
    ...DEFAULT_USER_SETTINGS,
    collapsedCollectionIds: [...DEFAULT_USER_SETTINGS.collapsedCollectionIds],
  };
}

function cloneDefaultSyncSettings(): SyncSettings {
  return { ...DEFAULT_SYNC_SETTINGS };
}

function parseUserSettings(raw: unknown): UserSettings {
  if (raw === undefined || raw === null) {
    return cloneDefaultUserSettings();
  }
  const parsed = userSettingsSchema.safeParse(raw);
  return parsed.success ? parsed.data : cloneDefaultUserSettings();
}

function parseSyncSettings(raw: unknown): SyncSettings {
  if (raw === undefined || raw === null) {
    return cloneDefaultSyncSettings();
  }
  const parsed = syncSettingsSchema.safeParse(raw);
  return parsed.success ? parsed.data : cloneDefaultSyncSettings();
}

async function readRawStorageValue(key: string): Promise<unknown> {
  const record = await browser.storage.local.get(key);
  return record[key];
}

async function readOrInitWorkspaceUnlocked(): Promise<OpenTabTabExportV1> {
  const raw = await readRawStorageValue(STORAGE_KEYS.WORKSPACE);
  if (raw === undefined) {
    const initial = createDefaultWorkspace();
    await browser.storage.local.set({ [STORAGE_KEYS.WORKSPACE]: initial });
    return initial;
  }

  const parsed = openTabTabExportV1Schema.safeParse(raw);
  if (!parsed.success) {
    return createDefaultWorkspace();
  }

  return sanitizeWorkspaceFavicons(parsed.data);
}

async function readCurrentWorkspaceUpdatedAtUnlocked(): Promise<number> {
  const raw = await readRawStorageValue(STORAGE_KEYS.WORKSPACE);
  const parsed = openTabTabExportV1Schema.safeParse(raw);
  return parsed.success ? parsed.data.updatedAt : 0;
}

async function persistWorkspaceUnlocked(
  workspace: OpenTabTabExportV1,
  options?: SaveWorkspaceOptions,
  knownCurrentUpdatedAt?: number,
): Promise<OpenTabTabExportV1> {
  const parsed = openTabTabExportV1Schema.parse(workspace);
  const sanitized = sanitizeWorkspaceFavicons(parsed);

  let nextUpdatedAt = sanitized.updatedAt;
  if (!options?.preserveUpdatedAt) {
    const currentUpdatedAt =
      knownCurrentUpdatedAt ?? (await readCurrentWorkspaceUpdatedAtUnlocked());
    nextUpdatedAt = Math.max(Date.now(), currentUpdatedAt + 1);
  }

  const nextWorkspace: OpenTabTabExportV1 = {
    ...sanitized,
    updatedAt: nextUpdatedAt,
  };

  if (options?.markPendingSync !== false) {
    await withKeyLock(STORAGE_KEYS.SYNC, async () => {
      const currentSync = parseSyncSettings(await readRawStorageValue(STORAGE_KEYS.SYNC));
      const shouldMarkPending =
        currentSync.autoSync &&
        currentSync.githubToken.trim().length > 0 &&
        !currentSync.pendingSync;

      if (shouldMarkPending) {
        const updatedSync = syncSettingsSchema.parse({
          ...currentSync,
          pendingSync: true,
        });
        await browser.storage.local.set({
          [STORAGE_KEYS.WORKSPACE]: nextWorkspace,
          [STORAGE_KEYS.SYNC]: updatedSync,
        });
      } else {
        await browser.storage.local.set({ [STORAGE_KEYS.WORKSPACE]: nextWorkspace });
      }
    });
  } else {
    await browser.storage.local.set({ [STORAGE_KEYS.WORKSPACE]: nextWorkspace });
  }

  return nextWorkspace;
}

export async function getWorkspaceUpdatedAt(): Promise<number> {
  return readCurrentWorkspaceUpdatedAtUnlocked();
}

/**
 * Reads the persisted workspace from `chrome.storage.local`, lazily initializing
 * an untouched starter workspace (`updatedAt: 0`) on first run without marking `pendingSync`.
 */
export async function getWorkspace(): Promise<OpenTabTabExportV1> {
  const raw = await readRawStorageValue(STORAGE_KEYS.WORKSPACE);
  if (raw === undefined) {
    return withKeyLock(STORAGE_KEYS.WORKSPACE, () => readOrInitWorkspaceUnlocked());
  }

  const parsed = openTabTabExportV1Schema.safeParse(raw);
  if (!parsed.success) {
    return createDefaultWorkspace();
  }

  return sanitizeWorkspaceFavicons(parsed.data);
}

/**
 * Validates, sanitizes favicons, bumps `updatedAt` monotonically (unless `preserveUpdatedAt`),
 * and atomically writes the workspace together with `pendingSync: true` when auto-sync is enabled.
 */
export async function saveWorkspace(
  workspace: OpenTabTabExportV1,
  options?: SaveWorkspaceOptions,
): Promise<OpenTabTabExportV1> {
  return withKeyLock(STORAGE_KEYS.WORKSPACE, () => persistWorkspaceUnlocked(workspace, options));
}

/**
 * Serialized atomic read-modify-write for workspace updates.
 * Returning the input `current` reference unchanged skips persistence and timestamp bumps.
 */
export async function mutateWorkspace(
  updater: (current: OpenTabTabExportV1) => OpenTabTabExportV1,
  options?: SaveWorkspaceOptions,
): Promise<OpenTabTabExportV1> {
  return withKeyLock(STORAGE_KEYS.WORKSPACE, async () => {
    const current = await readOrInitWorkspaceUnlocked();
    const updated = updater(current);
    if (updated === current) {
      return current;
    }
    return persistWorkspaceUnlocked(updated, options, current.updatedAt);
  });
}

export async function getSettings(): Promise<UserSettings> {
  const raw = await readRawStorageValue(STORAGE_KEYS.SETTINGS);
  return parseUserSettings(raw);
}

export async function saveSettings(settings: UserSettings): Promise<UserSettings> {
  return withKeyLock(STORAGE_KEYS.SETTINGS, async () => {
    const validated = userSettingsSchema.parse(settings);
    await browser.storage.local.set({ [STORAGE_KEYS.SETTINGS]: validated });
    return validated;
  });
}

export async function updateSettings(patch: Partial<UserSettings>): Promise<UserSettings> {
  return withKeyLock(STORAGE_KEYS.SETTINGS, async () => {
    const current = parseUserSettings(await readRawStorageValue(STORAGE_KEYS.SETTINGS));
    const validated = userSettingsSchema.parse({ ...current, ...patch });
    await browser.storage.local.set({ [STORAGE_KEYS.SETTINGS]: validated });
    return validated;
  });
}

export async function mutateSettings(
  updater: (current: UserSettings) => UserSettings,
): Promise<UserSettings> {
  return withKeyLock(STORAGE_KEYS.SETTINGS, async () => {
    const current = parseUserSettings(await readRawStorageValue(STORAGE_KEYS.SETTINGS));
    const updated = updater(current);
    if (updated === current) {
      return current;
    }
    const validated = userSettingsSchema.parse(updated);
    await browser.storage.local.set({ [STORAGE_KEYS.SETTINGS]: validated });
    return validated;
  });
}

export async function getSyncSettings(): Promise<SyncSettings> {
  const raw = await readRawStorageValue(STORAGE_KEYS.SYNC);
  return parseSyncSettings(raw);
}

export async function saveSyncSettings(sync: SyncSettings): Promise<SyncSettings> {
  return withKeyLock(STORAGE_KEYS.SYNC, async () => {
    const current = parseSyncSettings(await readRawStorageValue(STORAGE_KEYS.SYNC));
    const tokenChanged = sync.githubToken.trim() !== current.githubToken.trim();
    const candidate: SyncSettings =
      tokenChanged && sync.gistId === current.gistId
        ? {
            ...sync,
            gistId: null,
            lastSyncedAt: null,
            lastSyncError: null,
          }
        : sync;
    const validated = syncSettingsSchema.parse(candidate);
    await browser.storage.local.set({ [STORAGE_KEYS.SYNC]: validated });
    return validated;
  });
}

/**
 * Merges a partial patch into `SyncSettings`.
 * Changing `githubToken` automatically resets cached account-scoped metadata
 * (`gistId`, `lastSyncedAt`, `lastSyncError`) unless explicitly provided in `patch`.
 */
export async function updateSyncSettings(patch: Partial<SyncSettings>): Promise<SyncSettings> {
  return withKeyLock(STORAGE_KEYS.SYNC, async () => {
    const current = parseSyncSettings(await readRawStorageValue(STORAGE_KEYS.SYNC));
    const tokenChanged =
      patch.githubToken !== undefined && patch.githubToken.trim() !== current.githubToken.trim();
    const resetFields: Partial<SyncSettings> = tokenChanged
      ? {
          gistId: null,
          lastSyncedAt: null,
          lastSyncError: null,
        }
      : {};
    const validated = syncSettingsSchema.parse({ ...current, ...resetFields, ...patch });
    await browser.storage.local.set({ [STORAGE_KEYS.SYNC]: validated });
    return validated;
  });
}

export async function mutateSyncSettings(
  updater: (current: SyncSettings) => SyncSettings | Promise<SyncSettings>,
): Promise<SyncSettings> {
  return withKeyLock(STORAGE_KEYS.SYNC, async () => {
    const current = parseSyncSettings(await readRawStorageValue(STORAGE_KEYS.SYNC));
    const updated = await updater(current);
    if (updated === current) {
      return current;
    }
    const validated = syncSettingsSchema.parse(updated);
    await browser.storage.local.set({ [STORAGE_KEYS.SYNC]: validated });
    return validated;
  });
}

/** Subscribes to validated local-area workspace changes; returns an unsubscribe cleanup function. */
export function subscribeWorkspace(listener: (workspace: OpenTabTabExportV1) => void): () => void {
  const handleChange: StorageChangeListener = (changes, areaName) => {
    if (areaName !== "local") {
      return;
    }
    const change = changes[STORAGE_KEYS.WORKSPACE];
    if (!change) {
      return;
    }

    if (change.newValue === undefined) {
      listener(createDefaultWorkspace());
      return;
    }

    const parsed = openTabTabExportV1Schema.safeParse(change.newValue);
    if (parsed.success) {
      listener(sanitizeWorkspaceFavicons(parsed.data));
    }
  };

  browser.storage.onChanged.addListener(handleChange);
  return () => {
    browser.storage.onChanged.removeListener(handleChange);
  };
}

export function subscribeSettings(listener: (settings: UserSettings) => void): () => void {
  const handleChange: StorageChangeListener = (changes, areaName) => {
    if (areaName !== "local") {
      return;
    }
    const change = changes[STORAGE_KEYS.SETTINGS];
    if (!change) {
      return;
    }

    if (change.newValue === undefined) {
      listener(cloneDefaultUserSettings());
      return;
    }

    const parsed = userSettingsSchema.safeParse(change.newValue);
    if (parsed.success) {
      listener(parsed.data);
    }
  };

  browser.storage.onChanged.addListener(handleChange);
  return () => {
    browser.storage.onChanged.removeListener(handleChange);
  };
}

export function subscribeSyncSettings(listener: (sync: SyncSettings) => void): () => void {
  const handleChange: StorageChangeListener = (changes, areaName) => {
    if (areaName !== "local") {
      return;
    }
    const change = changes[STORAGE_KEYS.SYNC];
    if (!change) {
      return;
    }

    if (change.newValue === undefined) {
      listener(cloneDefaultSyncSettings());
      return;
    }

    const parsed = syncSettingsSchema.safeParse(change.newValue);
    if (parsed.success) {
      listener(parsed.data);
    }
  };

  browser.storage.onChanged.addListener(handleChange);
  return () => {
    browser.storage.onChanged.removeListener(handleChange);
  };
}
