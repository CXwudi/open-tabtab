import { z } from "zod";
import { createId, hasAsciiControlChar, sanitizeFavIconUrl } from "@/lib/utils";

/** Keys persisted in `chrome.storage.local`. Only `WORKSPACE` is synced remotely. */
export const STORAGE_KEYS = {
  WORKSPACE: "open_tabtab:workspace",
  SETTINGS: "open_tabtab:settings",
  SYNC: "open_tabtab:sync",
} as const;

export const CHROME_GROUP_COLORS = [
  "grey",
  "blue",
  "red",
  "yellow",
  "green",
  "pink",
  "purple",
  "cyan",
  "orange",
] as const;

export const chromeGroupColorSchema = z.enum(CHROME_GROUP_COLORS);
export type ChromeGroupColor = z.infer<typeof chromeGroupColorSchema>;

const ALLOWED_TAB_PROTOCOLS = new Set([
  "http:",
  "https:",
  "chrome:",
  "edge:",
  "brave:",
  "vivaldi:",
  "opera:",
  "arc:",
  "devtools:",
  "file:",
  "about:",
  "view-source:",
  "chrome-extension:",
  "ftp:",
]);

/**
 * Validates that a tab URL uses an allowed browser protocol and contains no control characters.
 * Rejects executable schemes (`javascript:`, `vbscript:`, `data:`) and nested `view-source:` bypasses.
 */
export function isAllowedTabUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed || hasAsciiControlChar(trimmed)) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  if (!ALLOWED_TAB_PROTOCOLS.has(parsed.protocol)) {
    return false;
  }

  if (parsed.protocol === "view-source:") {
    const inner = trimmed.slice("view-source:".length).trim();
    if (!inner) {
      return false;
    }

    try {
      const innerParsed = new URL(inner);
      return (
        innerParsed.protocol !== "view-source:" && ALLOWED_TAB_PROTOCOLS.has(innerParsed.protocol)
      );
    } catch {
      return false;
    }
  }

  return true;
}

/** Maximum valid JavaScript `Date` epoch millisecond value (`±8.64e15`). */
export const MAX_VALID_TIMESTAMP_MS = 8_640_000_000_000_000;

const timestampSchema = z.number().int().nonnegative().max(MAX_VALID_TIMESTAMP_MS);

export const savedTabItemSchema = z.object({
  id: z.string().min(1),
  type: z.literal("tab"),
  title: z.string(),
  url: z
    .string()
    .trim()
    .min(1, "Tab URL cannot be empty")
    .refine(isAllowedTabUrl, "Tab URL uses an invalid or disallowed protocol"),
  favIconUrl: z.string().optional(),
  createdAt: timestampSchema,
});
export type SavedTabItem = z.infer<typeof savedTabItemSchema>;

export const savedNoteItemSchema = z.object({
  id: z.string().min(1),
  type: z.literal("note"),
  title: z.string(),
  content: z.string(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type SavedNoteItem = z.infer<typeof savedNoteItemSchema>;

export const collectionItemSchema = z.discriminatedUnion("type", [
  savedTabItemSchema,
  savedNoteItemSchema,
]);
export type CollectionItem = z.infer<typeof collectionItemSchema>;

export const collectionSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  color: chromeGroupColorSchema.optional(),
  pinned: z.boolean(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  items: z.array(collectionItemSchema),
});
export type Collection = z.infer<typeof collectionSchema>;

export const spaceSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  icon: z.string().min(1),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  collections: z.array(collectionSchema),
});
export type Space = z.infer<typeof spaceSchema>;

/**
 * Canonical v1 workspace payload shared by `chrome.storage.local`, manual JSON backups,
 * and GitHub Gist sync (`open-tabtab-sync.json`). Spaces, collections, and items are stored
 * in natural visual order (top-to-bottom, left-to-right).
 *
 * Invariant: `updatedAt` stays `0` on untouched installs and advances monotonically on user edits
 * so auto-sync never overwrites an existing remote Gist from a fresh browser profile.
 */
export const openTabTabExportV1Schema = z.object({
  app: z.literal("open-tabtab"),
  schemaVersion: z.literal(1),
  updatedAt: timestampSchema,
  spaces: z.array(spaceSchema),
});
export type OpenTabTabExportV1 = z.infer<typeof openTabTabExportV1Schema>;

export const openTabModeSchema = z.enum(["newtab", "replace"]);
export type OpenTabMode = z.infer<typeof openTabModeSchema>;

export const themeModeSchema = z.enum(["light", "dark", "system"]);
export type ThemeMode = z.infer<typeof themeModeSchema>;

export const cardDensitySchema = z.enum(["normal", "compact"]);
export type CardDensity = z.infer<typeof cardDensitySchema>;

export const sessionTabSortSchema = z.enum(["asc", "desc"]);
export type SessionTabSort = z.infer<typeof sessionTabSortSchema>;

export const userSettingsSchema = z.object({
  openTabMode: openTabModeSchema.default("newtab"),
  openCollectionAsGroup: z.boolean().default(true),
  closeTabsOnSave: z.boolean().default(true),
  removeOnAltClick: z.boolean().default(true),
  collapsedCollectionIds: z.array(z.string()).default([]),
  theme: themeModeSchema.default("system"),
  cardDensity: cardDensitySchema.default("normal"),
  lastActiveSpaceId: z.string().nullable().default(null),
  isSidebarCollapsed: z.boolean().default(false),
  isSessionBarCollapsed: z.boolean().default(false),
  sessionTabSort: sessionTabSortSchema.default("asc"),
  showPinnedTabs: z.boolean().default(true),
});
export type UserSettings = z.infer<typeof userSettingsSchema>;

export const DEFAULT_USER_SETTINGS: UserSettings = {
  openTabMode: "newtab",
  openCollectionAsGroup: true,
  closeTabsOnSave: true,
  removeOnAltClick: true,
  collapsedCollectionIds: [],
  theme: "system",
  cardDensity: "normal",
  lastActiveSpaceId: null,
  isSidebarCollapsed: false,
  isSessionBarCollapsed: false,
  sessionTabSort: "asc",
  showPinnedTabs: true,
};

export const syncSettingsSchema = z.object({
  githubToken: z.string().default(""),
  gistId: z.string().nullable().default(null),
  autoSync: z.boolean().default(false),
  pendingSync: z.boolean().default(false),
  lastSyncedAt: timestampSchema.nullable().default(null),
  lastSyncError: z.string().nullable().default(null),
});
export type SyncSettings = z.infer<typeof syncSettingsSchema>;

export const DEFAULT_SYNC_SETTINGS: SyncSettings = {
  githubToken: "",
  gistId: null,
  autoSync: false,
  pendingSync: false,
  lastSyncedAt: null,
  lastSyncError: null,
};

/**
 * Builds the untouched starter workspace (`updatedAt: 0`) for a brand-new install.
 * Keeping `updatedAt: 0` signals Gist auto-sync to pull remote data rather than push an empty space.
 */
export function createDefaultWorkspace(): OpenTabTabExportV1 {
  return {
    app: "open-tabtab",
    schemaVersion: 1,
    updatedAt: 0,
    spaces: [
      {
        id: createId(),
        name: "My Space",
        icon: "compass",
        createdAt: 0,
        updatedAt: 0,
        collections: [],
      },
    ],
  };
}

export function sanitizeTabItemFavicon(item: SavedTabItem): SavedTabItem {
  const sanitized = sanitizeFavIconUrl(item.favIconUrl);
  if (sanitized === undefined) {
    if (!("favIconUrl" in item)) {
      return item;
    }
    const { favIconUrl: _dropped, ...rest } = item;
    return rest;
  }

  if (item.favIconUrl === sanitized) {
    return item;
  }

  return {
    ...item,
    favIconUrl: sanitized,
  };
}

/** Returns a copy of `workspace` with unsafe or >2 KB `data:` favicons stripped from all tab items. */
export function sanitizeWorkspaceFavicons(workspace: OpenTabTabExportV1): OpenTabTabExportV1 {
  return {
    ...workspace,
    spaces: workspace.spaces.map((space) => ({
      ...space,
      collections: space.collections.map((collection) => ({
        ...collection,
        items: collection.items.map((item) =>
          item.type === "tab" ? sanitizeTabItemFavicon(item) : { ...item },
        ),
      })),
    })),
  };
}

/**
 * Ensures every Space, Collection, and CollectionItem ID in `workspace` is globally unique.
 * Preserves the first occurrence of each ID and regenerates only subsequent collisions
 * (protecting React keys, drag-and-drop IDs, and item deletions on imported/pulled backups).
 */
export function ensureUniqueWorkspaceIds(workspace: OpenTabTabExportV1): OpenTabTabExportV1 {
  const seenIds = new Set<string>();
  const allocate = (candidate: string): string => {
    let nextId = candidate;
    while (seenIds.has(nextId)) {
      nextId = createId();
    }
    seenIds.add(nextId);
    return nextId;
  };

  return {
    ...workspace,
    spaces: workspace.spaces.map((space) => ({
      ...space,
      id: allocate(space.id),
      collections: space.collections.map((collection) => ({
        ...collection,
        id: allocate(collection.id),
        items: collection.items.map((item) => ({
          ...item,
          id: allocate(item.id),
        })),
      })),
    })),
  };
}
