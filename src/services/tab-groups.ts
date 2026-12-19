import { type Browser, browser } from "wxt/browser";
import { createId, sanitizeFavIconUrl } from "@/lib/utils";
import { mutateWorkspace } from "@/services/storage";
import {
  type ChromeGroupColor,
  type Collection,
  type OpenTabMode,
  type SavedTabItem,
  type SessionTabSort,
  chromeGroupColorSchema,
  isAllowedTabUrl,
} from "@/types/schema";

export const TAB_GROUP_ID_NONE = -1;

const EXCLUDED_NEWTAB_PREFIXES = [
  "chrome://newtab",
  "edge://newtab",
  "brave://newtab",
  "about:newtab",
] as const;

export interface LiveTab {
  tabId: number;
  windowId: number;
  index: number;
  title: string;
  url: string;
  favIconUrl?: string;
  pinned: boolean;
  active: boolean;
  groupId: number;
}

export interface LiveTabGroup {
  groupId: number;
  windowId: number;
  title: string;
  color: ChromeGroupColor;
  collapsed: boolean;
}

export interface LiveSessionSnapshot {
  tabs: LiveTab[];
  groupsById: Record<number, LiveTabGroup>;
}

export type SessionEntry =
  | { type: "tab"; tab: LiveTab }
  | { type: "group"; group: LiveTabGroup; tabs: LiveTab[] };

export interface ChromeGroupColorStyle {
  label: string;
  dotClass: string;
  badgeBgClass: string;
  borderClass: string;
  textClass: string;
}

export const CHROME_GROUP_COLOR_STYLES: Record<ChromeGroupColor, ChromeGroupColorStyle> = {
  grey: {
    label: "Grey",
    dotClass: "bg-zinc-500 dark:bg-zinc-400",
    badgeBgClass: "bg-zinc-500/12 dark:bg-zinc-400/20",
    borderClass: "border-zinc-500/30 dark:border-zinc-400/35",
    textClass: "text-zinc-700 dark:text-zinc-300",
  },
  blue: {
    label: "Blue",
    dotClass: "bg-blue-500 dark:bg-blue-400",
    badgeBgClass: "bg-blue-500/12 dark:bg-blue-400/20",
    borderClass: "border-blue-500/30 dark:border-blue-400/35",
    textClass: "text-blue-700 dark:text-blue-300",
  },
  red: {
    label: "Red",
    dotClass: "bg-red-500 dark:bg-red-400",
    badgeBgClass: "bg-red-500/12 dark:bg-red-400/20",
    borderClass: "border-red-500/30 dark:border-red-400/35",
    textClass: "text-red-700 dark:text-red-300",
  },
  yellow: {
    label: "Yellow",
    dotClass: "bg-amber-500 dark:bg-amber-400",
    badgeBgClass: "bg-amber-500/14 dark:bg-amber-400/20",
    borderClass: "border-amber-500/35 dark:border-amber-400/35",
    textClass: "text-amber-800 dark:text-amber-300",
  },
  green: {
    label: "Green",
    dotClass: "bg-emerald-500 dark:bg-emerald-400",
    badgeBgClass: "bg-emerald-500/12 dark:bg-emerald-400/20",
    borderClass: "border-emerald-500/30 dark:border-emerald-400/35",
    textClass: "text-emerald-700 dark:text-emerald-300",
  },
  pink: {
    label: "Pink",
    dotClass: "bg-pink-500 dark:bg-pink-400",
    badgeBgClass: "bg-pink-500/12 dark:bg-pink-400/20",
    borderClass: "border-pink-500/30 dark:border-pink-400/35",
    textClass: "text-pink-700 dark:text-pink-300",
  },
  purple: {
    label: "Purple",
    dotClass: "bg-purple-500 dark:bg-purple-400",
    badgeBgClass: "bg-purple-500/12 dark:bg-purple-400/20",
    borderClass: "border-purple-500/30 dark:border-purple-400/35",
    textClass: "text-purple-700 dark:text-purple-300",
  },
  cyan: {
    label: "Cyan",
    dotClass: "bg-cyan-500 dark:bg-cyan-400",
    badgeBgClass: "bg-cyan-500/12 dark:bg-cyan-400/20",
    borderClass: "border-cyan-500/30 dark:border-cyan-400/35",
    textClass: "text-cyan-700 dark:text-cyan-300",
  },
  orange: {
    label: "Orange",
    dotClass: "bg-orange-500 dark:bg-orange-400",
    badgeBgClass: "bg-orange-500/12 dark:bg-orange-400/20",
    borderClass: "border-orange-500/30 dark:border-orange-400/35",
    textClass: "text-orange-700 dark:text-orange-300",
  },
};

export interface QuerySessionOptions {
  showPinnedTabs?: boolean;
}

export interface StashTabsAsCollectionOptions {
  spaceId: string;
  tabs: readonly LiveTab[];
  name?: string;
  color?: ChromeGroupColor;
  closeTabs: boolean;
  keepOpen?: boolean;
  prepend?: boolean;
}

export interface StashChromeTabGroupOptions {
  spaceId: string;
  group: LiveTabGroup;
  tabs: readonly LiveTab[];
  closeTabs: boolean;
  keepOpen?: boolean;
  prepend?: boolean;
}

export interface StashCollectionResult {
  collection: Collection;
  closedTabIds: number[];
}

export interface StashLiveTabToCollectionOptions {
  spaceId: string;
  collectionId: string;
  tab: LiveTab;
  targetIndex?: number;
  closeTabs: boolean;
  keepOpen?: boolean;
}

export interface StashLiveTabResult {
  item: SavedTabItem;
  closed: boolean;
}

export interface OpenSavedTabOptions {
  openTabMode: OpenTabMode;
  openInBackground?: boolean;
  currentTabId?: number;
}

export interface OpenCollectionTabsOptions {
  openAsGroup: boolean;
  openInBackground?: boolean;
}

export interface OpenCollectionTabsResult {
  createdTabIds: number[];
  openedItemIds: string[];
  groupId: number | null;
}

export function normalizeChromeGroupColor(color?: string): ChromeGroupColor {
  if (typeof color !== "string") {
    return "grey";
  }
  const parsed = chromeGroupColorSchema.safeParse(color.trim().toLowerCase());
  return parsed.success ? parsed.data : "grey";
}

function getExtensionRootUrl(): string {
  try {
    return browser.runtime.getURL("/").toLowerCase();
  } catch {
    return "";
  }
}

export function isExcludedLiveTabUrl(rawUrl?: string): boolean {
  if (typeof rawUrl !== "string") {
    return true;
  }

  const trimmed = rawUrl.trim();
  if (!trimmed || !isAllowedTabUrl(trimmed)) {
    return true;
  }

  const lower = trimmed.toLowerCase();

  for (const prefix of EXCLUDED_NEWTAB_PREFIXES) {
    if (lower.startsWith(prefix)) {
      return true;
    }
  }

  const extensionRootUrl = getExtensionRootUrl();
  if (extensionRootUrl) {
    const extensionOrigin = extensionRootUrl.endsWith("/")
      ? extensionRootUrl.slice(0, -1)
      : extensionRootUrl;
    if (lower.startsWith(extensionRootUrl) || lower === extensionOrigin) {
      return true;
    }
  }

  return false;
}

async function queryWindowTabGroups(windowId: number): Promise<Browser.tabGroups.TabGroup[]> {
  if (typeof browser.tabGroups?.query !== "function") {
    return [];
  }

  try {
    return await browser.tabGroups.query({ windowId });
  } catch {
    return [];
  }
}

/**
 * Queries current-window browser tabs and native Chrome Tab Groups, excluding browser
 * newtab pages and Open TabTab's own origin while sanitizing favicons and sorting by tab index.
 */
export async function queryCurrentWindowSession(
  options?: QuerySessionOptions,
): Promise<LiveSessionSnapshot> {
  const showPinnedTabs = options?.showPinnedTabs ?? true;
  const rawTabs = await browser.tabs.query({ currentWindow: true });

  const firstWindowId = rawTabs.find((tab) => typeof tab.windowId === "number")?.windowId;
  const windowId = firstWindowId ?? browser.windows?.WINDOW_ID_CURRENT ?? -2;

  const rawGroups = await queryWindowTabGroups(windowId);
  const groupsById: Record<number, LiveTabGroup> = {};

  for (const group of rawGroups) {
    if (typeof group.id !== "number" || group.id <= TAB_GROUP_ID_NONE) {
      continue;
    }
    groupsById[group.id] = {
      groupId: group.id,
      windowId: typeof group.windowId === "number" ? group.windowId : windowId,
      title: typeof group.title === "string" ? group.title : "",
      color: normalizeChromeGroupColor(group.color),
      collapsed: group.collapsed,
    };
  }

  const tabs: LiveTab[] = [];
  for (const tab of rawTabs) {
    if (typeof tab.id !== "number") {
      continue;
    }

    const resolvedUrl = (tab.url?.trim() ? tab.url : tab.pendingUrl)?.trim() ?? "";
    if (isExcludedLiveTabUrl(resolvedUrl)) {
      continue;
    }

    const pinned = tab.pinned;
    if (!showPinnedTabs && pinned) {
      continue;
    }

    const favIconUrl = sanitizeFavIconUrl(tab.favIconUrl);
    const groupId =
      typeof tab.groupId === "number" && tab.groupId > TAB_GROUP_ID_NONE
        ? tab.groupId
        : TAB_GROUP_ID_NONE;

    const liveTab: LiveTab = {
      tabId: tab.id,
      windowId: typeof tab.windowId === "number" ? tab.windowId : windowId,
      index: typeof tab.index === "number" ? tab.index : 0,
      title: tab.title?.trim() || resolvedUrl,
      url: resolvedUrl,
      ...(favIconUrl !== undefined ? { favIconUrl } : {}),
      pinned,
      active: tab.active,
      groupId,
    };

    tabs.push(liveTab);
  }

  tabs.sort((a, b) => a.index - b.index || a.tabId - b.tabId);

  return { tabs, groupsById };
}

/**
 * Groups contiguous tabs sharing a valid Chrome Tab Group ID into collapsible group entries
 * while leaving ungrouped tabs as standalone rows, honoring the user's `asc` / `desc` sort order.
 */
export function buildSessionEntries(
  tabs: readonly LiveTab[],
  groupsById: Record<number, LiveTabGroup>,
  sortOrder: SessionTabSort = "asc",
): SessionEntry[] {
  const orderedTabs = tabs.toSorted((a, b) => a.index - b.index);
  if (sortOrder === "desc") {
    orderedTabs.reverse();
  }

  const entries: SessionEntry[] = [];

  for (const tab of orderedTabs) {
    const group = tab.groupId > TAB_GROUP_ID_NONE ? groupsById[tab.groupId] : undefined;
    if (!group) {
      entries.push({ type: "tab", tab });
      continue;
    }

    const previous = entries[entries.length - 1];
    if (previous?.type === "group" && previous.group.groupId === group.groupId) {
      previous.tabs.push(tab);
    } else {
      entries.push({ type: "group", group, tabs: [tab] });
    }
  }

  return entries;
}

export async function focusLiveTab(tabId: number): Promise<void> {
  await browser.tabs.update(tabId, { active: true });
}

export async function closeLiveTabs(tabIds: readonly number[]): Promise<number[]> {
  const uniqueIds = Array.from(new Set(tabIds.filter((id) => Number.isInteger(id) && id >= 0)));
  if (uniqueIds.length === 0) {
    return [];
  }

  try {
    await browser.tabs.remove(uniqueIds);
    return uniqueIds;
  } catch {
    const closedIds: number[] = [];
    for (const tabId of uniqueIds) {
      try {
        await browser.tabs.remove(tabId);
        closedIds.push(tabId);
      } catch {
        // Ignore tabs that were already closed between query and remove.
      }
    }
    return closedIds;
  }
}

export async function toggleLiveTabGroupCollapsed(
  groupId: number,
  collapsed: boolean,
): Promise<void> {
  if (typeof browser.tabGroups?.update !== "function") {
    return;
  }
  await browser.tabGroups.update(groupId, { collapsed });
}

export async function updateLiveTabGroupColor(
  groupId: number,
  color: ChromeGroupColor,
): Promise<void> {
  if (typeof browser.tabGroups?.update !== "function") {
    return;
  }
  await browser.tabGroups.update(groupId, { color });
}

export async function dropLiveTabGroup(tabs: readonly LiveTab[]): Promise<number[]> {
  const nonPinnedIds = tabs.filter((tab) => !tab.pinned).map((tab) => tab.tabId);
  return closeLiveTabs(nonPinnedIds);
}

export function formatStashCollectionName(date: Date = new Date()): string {
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${year}-${month}-${day} ${hours}:${minutes}`;
}

export function liveTabToSavedTabItem(tab: LiveTab, createdAt: number = Date.now()): SavedTabItem {
  const trimmedUrl = tab.url.trim();
  const favIconUrl = sanitizeFavIconUrl(tab.favIconUrl);
  const base: SavedTabItem = {
    id: createId(),
    type: "tab",
    title: tab.title.trim() || trimmedUrl,
    url: trimmedUrl,
    createdAt,
  };
  return favIconUrl !== undefined ? { ...base, favIconUrl } : base;
}

function clampInsertIndex(length: number, targetIndex?: number): number {
  if (targetIndex === undefined) {
    return length;
  }
  return Math.max(0, Math.min(length, targetIndex));
}

/**
 * Saves live browser tabs into a new Collection in `spaceId`.
 * Data-safety invariant: persists to `chrome.storage.local` first, and only closes
 * non-pinned live tabs after storage succeeds (skipped when `!closeTabs || keepOpen`).
 */
export async function stashTabsAsCollection(
  options: StashTabsAsCollectionOptions,
): Promise<StashCollectionResult | null> {
  const saveableTabs = options.tabs.filter((tab) => !isExcludedLiveTabUrl(tab.url));
  if (saveableTabs.length === 0) {
    return null;
  }

  const now = Date.now();
  const baseCollection: Collection = {
    id: createId(),
    name: options.name?.trim() || formatStashCollectionName(new Date(now)),
    pinned: false,
    createdAt: now,
    updatedAt: now,
    items: saveableTabs.map((tab) => liveTabToSavedTabItem(tab, now)),
  };
  const collection: Collection = options.color
    ? { ...baseCollection, color: options.color }
    : baseCollection;

  let persisted = false;
  await mutateWorkspace((current) => {
    if (!current.spaces.some((space) => space.id === options.spaceId)) {
      return current;
    }

    persisted = true;
    return {
      ...current,
      spaces: current.spaces.map((space) => {
        if (space.id !== options.spaceId) {
          return space;
        }
        return {
          ...space,
          updatedAt: now,
          collections: options.prepend
            ? [collection, ...space.collections]
            : [...space.collections, collection],
        };
      }),
    };
  });

  if (!persisted) {
    return null;
  }

  let closedTabIds: number[] = [];
  if (options.closeTabs && !options.keepOpen) {
    const closableIds = saveableTabs.filter((tab) => !tab.pinned).map((tab) => tab.tabId);
    closedTabIds = await closeLiveTabs(closableIds);
  }

  return { collection, closedTabIds };
}

/** Stashes a live Chrome Tab Group into a Collection, preserving its title and native 9-color badge. */
export async function stashChromeTabGroup(
  options: StashChromeTabGroupOptions,
): Promise<StashCollectionResult | null> {
  const orderedTabs = options.tabs.toSorted((a, b) => a.index - b.index);
  return stashTabsAsCollection({
    spaceId: options.spaceId,
    tabs: orderedTabs,
    name: options.group.title.trim() || undefined,
    color: options.group.color,
    closeTabs: options.closeTabs,
    keepOpen: options.keepOpen,
    prepend: options.prepend,
  });
}

/**
 * Stashes a single dragged live tab into an existing Collection at `targetIndex`,
 * persisting first and only closing the live tab afterward when unpinned and `closeTabs && !keepOpen`.
 */
export async function stashLiveTabToCollection(
  options: StashLiveTabToCollectionOptions,
): Promise<StashLiveTabResult | null> {
  if (isExcludedLiveTabUrl(options.tab.url)) {
    return null;
  }

  const now = Date.now();
  const item = liveTabToSavedTabItem(options.tab, now);

  let persisted = false;
  await mutateWorkspace((current) => {
    const targetSpace = current.spaces.find((space) => space.id === options.spaceId);
    if (!targetSpace?.collections.some((collection) => collection.id === options.collectionId)) {
      return current;
    }

    persisted = true;
    return {
      ...current,
      spaces: current.spaces.map((space) => {
        if (space.id !== options.spaceId) {
          return space;
        }
        return {
          ...space,
          updatedAt: now,
          collections: space.collections.map((collection) => {
            if (collection.id !== options.collectionId) {
              return collection;
            }
            const index = clampInsertIndex(collection.items.length, options.targetIndex);
            return {
              ...collection,
              updatedAt: now,
              items: [...collection.items.slice(0, index), item, ...collection.items.slice(index)],
            };
          }),
        };
      }),
    };
  });

  if (!persisted) {
    return null;
  }

  let closed = false;
  if (options.closeTabs && !options.keepOpen && !options.tab.pinned) {
    const closedIds = await closeLiveTabs([options.tab.tabId]);
    closed = closedIds.includes(options.tab.tabId);
  }

  return { item, closed };
}

/** Opens a saved Tab card respecting `openTabMode` (`newtab` vs `replace`) and background click modifiers. */
export async function openSavedTab(
  tab: SavedTabItem,
  options: OpenSavedTabOptions,
): Promise<number | null> {
  const url = tab.url.trim();
  if (!isAllowedTabUrl(url)) {
    return null;
  }

  if (options.openInBackground) {
    const created = await browser.tabs.create({ url, active: false });
    return typeof created.id === "number" ? created.id : null;
  }

  if (options.openTabMode === "replace") {
    if (typeof options.currentTabId === "number") {
      const updated = await browser.tabs.update(options.currentTabId, { url });
      return typeof updated?.id === "number" ? updated.id : options.currentTabId;
    }
    const updated = await browser.tabs.update({ url });
    return typeof updated?.id === "number" ? updated.id : null;
  }

  const created = await browser.tabs.create({ url, active: true });
  return typeof created.id === "number" ? created.id : null;
}

/**
 * Opens all `type: "tab"` URLs in a Collection (skipping `type: "note"` items).
 * When `openAsGroup` is enabled, groups created tabs via `chrome.tabs.group` and restores
 * the Collection's `{ title, color }` metadata. Continues past individual tab-creation errors.
 */
export async function openCollectionTabs(
  collection: Collection,
  options: OpenCollectionTabsOptions,
): Promise<OpenCollectionTabsResult> {
  const tabItems = collection.items.filter(
    (item): item is SavedTabItem => item.type === "tab" && isAllowedTabUrl(item.url.trim()),
  );

  if (tabItems.length === 0) {
    return { createdTabIds: [], openedItemIds: [], groupId: null };
  }

  const createdTabIds: number[] = [];
  const openedItemIds: string[] = [];
  for (const item of tabItems) {
    try {
      const created = await browser.tabs.create({
        url: item.url.trim(),
        active: false,
      });
      if (typeof created.id === "number") {
        createdTabIds.push(created.id);
        openedItemIds.push(item.id);
      }
    } catch {
      // Continue opening remaining tabs so one rejected URL does not lose partial progress.
    }
  }

  const [firstTabId, ...restTabIds] = createdTabIds;
  if (firstTabId === undefined) {
    return { createdTabIds: [], openedItemIds: [], groupId: null };
  }

  let groupId: number | null = null;
  if (options.openAsGroup && typeof browser.tabs.group === "function") {
    try {
      const groupedId = await browser.tabs.group({
        tabIds: [firstTabId, ...restTabIds],
      });
      if (typeof groupedId === "number" && groupedId > TAB_GROUP_ID_NONE) {
        groupId = groupedId;
        if (typeof browser.tabGroups?.update === "function") {
          try {
            await browser.tabGroups.update(groupId, {
              title: collection.name,
              ...(collection.color ? { color: collection.color } : {}),
            });
          } catch {
            // Keep the created Chrome Tab Group even if metadata update fails.
          }
        }
      }
    } catch {
      groupId = null;
    }
  }

  if (!options.openInBackground) {
    try {
      await browser.tabs.update(firstTabId, { active: true });
    } catch {
      // Ignore if the first created tab was closed before activation.
    }
  }

  return { createdTabIds, openedItemIds, groupId };
}
