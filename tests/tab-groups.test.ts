import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Browser, browser } from "wxt/browser";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { subscribeLiveTabEvents } from "@/hooks/useLiveTabs";
import {
  COMMAND_FOCUS_DASHBOARD,
  COMMAND_OPEN_DASHBOARD,
  MAX_PENDING_SYNC_RETRIES,
  PENDING_SYNC_ALARM_NAME,
  PENDING_SYNC_DELAY_MINUTES,
  PENDING_SYNC_RETRY_DELAY_MINUTES,
  focusOrOpenDashboard,
  handleCommand,
  handlePendingSyncAlarm,
  isDashboardTab,
  isDashboardTabUrl,
  openNewDashboardTab,
  reconcilePendingSyncAlarm,
  registerBackgroundListeners,
  resetPendingSyncRetryCount,
} from "@/services/background-handlers";
import { GIST_API_BASE, GIST_SYNC_FILENAME, GistSyncError } from "@/services/gist-sync";
import { serializeWorkspace } from "@/services/json-transfer";
import {
  getSyncSettings,
  getWorkspace,
  saveWorkspace,
  updateSyncSettings,
} from "@/services/storage";
import {
  CHROME_GROUP_COLOR_STYLES,
  type LiveTab,
  type LiveTabGroup,
  TAB_GROUP_ID_NONE,
  buildSessionEntries,
  closeLiveTabs,
  dropLiveTabGroup,
  focusLiveTab,
  formatStashCollectionName,
  isExcludedLiveTabUrl,
  liveTabToSavedTabItem,
  normalizeChromeGroupColor,
  openCollectionTabs,
  openSavedTab,
  queryCurrentWindowSession,
  stashChromeTabGroup,
  stashLiveTabToCollection,
  stashTabsAsCollection,
  toggleLiveTabGroupCollapsed,
  updateLiveTabGroupColor,
} from "@/services/tab-groups";
import {
  CHROME_GROUP_COLORS,
  type Collection,
  type OpenTabTabExportV1,
  STORAGE_KEYS,
  type SavedTabItem,
} from "@/types/schema";

const methodRestorers: Array<() => void> = [];

function stubMethod<T extends object, F extends (...args: never[]) => unknown>(
  target: T,
  key: keyof T,
  impl: F,
) {
  const original = target[key];
  const mockFn = vi.fn(impl);
  Reflect.set(target, key, mockFn);
  methodRestorers.push(() => {
    Reflect.set(target, key, original);
  });
  return mockFn;
}

function restoreStubbedMethods(): void {
  while (methodRestorers.length > 0) {
    methodRestorers.pop()?.();
  }
}

interface EventLike<L> {
  addListener(callback: L): void;
  removeListener(callback: L): void;
}

function mockBrowserEvent<Args extends unknown[]>(event: EventLike<(...args: Args) => void>) {
  const listeners = new Set<(...args: Args) => void>();
  vi.spyOn(event, "addListener").mockImplementation((listener) => {
    listeners.add(listener);
  });
  vi.spyOn(event, "removeListener").mockImplementation((listener) => {
    listeners.delete(listener);
  });
  return {
    listeners,
    trigger: (...args: Args) => {
      for (const listener of Array.from(listeners)) {
        listener(...args);
      }
    },
  };
}

function makeBrowserTab(overrides: Partial<Browser.tabs.Tab> = {}): Browser.tabs.Tab {
  return {
    id: 1,
    windowId: 10,
    index: 0,
    title: "Example",
    url: "https://example.com",
    pinned: false,
    active: false,
    highlighted: false,
    incognito: false,
    selected: false,
    discarded: false,
    autoDiscardable: true,
    frozen: false,
    lastAccessed: 0,
    groupId: TAB_GROUP_ID_NONE,
    ...overrides,
  };
}

function makeBrowserTabGroup(
  overrides: Partial<Browser.tabGroups.TabGroup> = {},
): Browser.tabGroups.TabGroup {
  return {
    id: 100,
    windowId: 10,
    title: "Research",
    color: "blue",
    collapsed: false,
    shared: false,
    ...overrides,
  };
}

function makeLiveTab(overrides: Partial<LiveTab> = {}): LiveTab {
  return {
    tabId: 1,
    windowId: 10,
    index: 0,
    title: "Example",
    url: "https://example.com",
    favIconUrl: "https://example.com/favicon.ico",
    pinned: false,
    active: false,
    groupId: TAB_GROUP_ID_NONE,
    ...overrides,
  };
}

function makeLiveGroup(overrides: Partial<LiveTabGroup> = {}): LiveTabGroup {
  return {
    groupId: 100,
    windowId: 10,
    title: "Research",
    color: "blue",
    collapsed: false,
    ...overrides,
  };
}

function makeWorkspace(overrides?: Partial<OpenTabTabExportV1>): OpenTabTabExportV1 {
  return {
    app: "open-tabtab",
    schemaVersion: 1,
    updatedAt: 1000,
    spaces: [
      {
        id: "space-1",
        name: "Work",
        icon: "code",
        createdAt: 100,
        updatedAt: 100,
        collections: [
          {
            id: "col-1",
            name: "Existing",
            color: "green",
            pinned: false,
            createdAt: 100,
            updatedAt: 100,
            items: [
              {
                id: "item-1",
                type: "tab",
                title: "Initial",
                url: "https://initial.example.com",
                createdAt: 100,
              },
            ],
          },
        ],
      },
    ],
    ...overrides,
  };
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

describe("Live tab & Chrome Tab Group service", () => {
  beforeEach(() => {
    fakeBrowser.reset();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    restoreStubbedMethods();
  });

  describe("URL exclusion, colors, and formatting helpers", () => {
    it("excludes empty, native newtab, extension, and disallowed URLs", () => {
      const extensionRoot = browser.runtime.getURL("/");
      const extensionNewTab = browser.runtime.getURL("/newtab.html");

      expect(isExcludedLiveTabUrl(undefined)).toBe(true);
      expect(isExcludedLiveTabUrl("")).toBe(true);
      expect(isExcludedLiveTabUrl("   ")).toBe(true);
      expect(isExcludedLiveTabUrl("chrome://newtab")).toBe(true);
      expect(isExcludedLiveTabUrl("chrome://newtab/")).toBe(true);
      expect(isExcludedLiveTabUrl("chrome://newtab/?foo=1")).toBe(true);
      expect(isExcludedLiveTabUrl("edge://newtab/")).toBe(true);
      expect(isExcludedLiveTabUrl("brave://newtab/")).toBe(true);
      expect(isExcludedLiveTabUrl("about:newtab")).toBe(true);
      expect(isExcludedLiveTabUrl("about:newtab#section")).toBe(true);
      expect(isExcludedLiveTabUrl(extensionRoot)).toBe(true);
      expect(isExcludedLiveTabUrl(extensionNewTab)).toBe(true);
      expect(isExcludedLiveTabUrl(`${extensionRoot}options.html`)).toBe(true);
      expect(isExcludedLiveTabUrl("javascript:alert(1)")).toBe(true);
      expect(isExcludedLiveTabUrl("data:text/html,<h1>hi</h1>")).toBe(true);
      expect(isExcludedLiveTabUrl("not-a-valid-url")).toBe(true);

      expect(isExcludedLiveTabUrl("https://example.com")).toBe(false);
      expect(isExcludedLiveTabUrl("http://localhost:3000/dashboard")).toBe(false);
      expect(isExcludedLiveTabUrl("chrome://extensions/")).toBe(false);
      expect(isExcludedLiveTabUrl("chrome-extension://other-extension/popup.html")).toBe(false);
    });

    it("normalizes all 9 Chrome group colors with grey fallback and exposes complete style metadata", () => {
      for (const color of CHROME_GROUP_COLORS) {
        expect(normalizeChromeGroupColor(color)).toBe(color);
        expect(normalizeChromeGroupColor(`  ${color.toUpperCase()}  `)).toBe(color);

        const style = CHROME_GROUP_COLOR_STYLES[color];
        expect(style.label.length).toBeGreaterThan(0);
        expect(style.dotClass.length).toBeGreaterThan(0);
        expect(style.badgeBgClass.length).toBeGreaterThan(0);
        expect(style.borderClass.length).toBeGreaterThan(0);
        expect(style.textClass.length).toBeGreaterThan(0);
      }

      expect(normalizeChromeGroupColor(undefined)).toBe("grey");
      expect(normalizeChromeGroupColor("")).toBe("grey");
      expect(normalizeChromeGroupColor("magenta")).toBe("grey");
    });

    it("formats readable local timestamps for stashed collections", () => {
      expect(formatStashCollectionName(new Date(2026, 0, 5, 7, 9))).toBe("2026-01-05 07:09");
      expect(formatStashCollectionName(new Date(2026, 11, 19, 16, 45))).toBe("2026-12-19 16:45");
    });
  });

  describe("queryCurrentWindowSession and buildSessionEntries", () => {
    it("queries current window tabs & groups, filters excluded/pinned tabs, sanitizes favicons, and sorts by index", async () => {
      const oversizedFavicon = `data:image/png;base64,${"A".repeat(3000)}`;
      const extensionNewTab = browser.runtime.getURL("/newtab.html");

      stubMethod(browser.tabs, "query", async (_queryInfo: Browser.tabs.QueryInfo) => [
        makeBrowserTab({
          id: 5,
          index: 4,
          title: "Grouped B",
          url: "https://b.example.com",
          groupId: 20,
          favIconUrl: "https://b.example.com/icon.png",
        }),
        makeBrowserTab({
          id: 1,
          index: 0,
          title: "Pinned Mail",
          url: "https://mail.example.com",
          pinned: true,
          favIconUrl: oversizedFavicon,
        }),
        makeBrowserTab({
          id: 2,
          index: 1,
          title: "New Tab",
          url: "chrome://newtab/",
        }),
        makeBrowserTab({
          id: 3,
          index: 2,
          title: "Open TabTab",
          url: extensionNewTab,
        }),
        makeBrowserTab({
          id: 4,
          index: 3,
          title: "",
          url: "",
          pendingUrl: "https://a.example.com",
          groupId: 20,
          favIconUrl: "javascript:alert(1)",
        }),
        makeBrowserTab({
          id: 6,
          index: 5,
          title: "Loading New Tab",
          url: "",
          pendingUrl: "edge://newtab/",
        }),
      ]);

      const queryGroupsSpy = stubMethod(
        browser.tabGroups,
        "query",
        async (_queryInfo: Browser.tabGroups.QueryInfo) => [
          makeBrowserTabGroup({
            id: 20,
            windowId: 10,
            title: "Sprint",
            color: "purple",
            collapsed: true,
          }),
        ],
      );

      const fullSession = await queryCurrentWindowSession();
      expect(queryGroupsSpy).toHaveBeenCalledWith({ windowId: 10 });
      expect(fullSession.tabs.map((tab) => tab.tabId)).toEqual([1, 4, 5]);
      expect(fullSession.tabs[0]?.favIconUrl).toBeUndefined();
      expect(fullSession.tabs[1]?.url).toBe("https://a.example.com");
      expect(fullSession.tabs[1]?.title).toBe("https://a.example.com");
      expect(fullSession.tabs[1]?.favIconUrl).toBeUndefined();
      expect(fullSession.tabs[2]?.favIconUrl).toBe("https://b.example.com/icon.png");
      expect(fullSession.groupsById[20]).toEqual({
        groupId: 20,
        windowId: 10,
        title: "Sprint",
        color: "purple",
        collapsed: true,
      });

      const unpinnedSession = await queryCurrentWindowSession({ showPinnedTabs: false });
      expect(unpinnedSession.tabs.map((tab) => tab.tabId)).toEqual([4, 5]);
    });

    it("falls back cleanly to empty groupsById when tabGroups.query fails", async () => {
      stubMethod(browser.tabs, "query", async () => [
        makeBrowserTab({ id: 1, index: 0, url: "https://example.com", groupId: 77 }),
      ]);
      stubMethod(browser.tabGroups, "query", async () => {
        throw new Error("tabGroups unsupported");
      });

      const session = await queryCurrentWindowSession();
      expect(session.tabs).toHaveLength(1);
      expect(session.groupsById).toEqual({});
    });

    it("groups contiguous tabs by groupId in ascending and descending order and keeps orphaned groupIds as plain tabs", () => {
      const groupA = makeLiveGroup({ groupId: 10, title: "Docs", color: "cyan" });
      const groupB = makeLiveGroup({ groupId: 20, title: "Bugs", color: "red" });
      const groupsById: Record<number, LiveTabGroup> = {
        10: groupA,
        20: groupB,
      };

      const tabs: LiveTab[] = [
        makeLiveTab({ tabId: 1, index: 0, title: "Ungrouped 1", groupId: TAB_GROUP_ID_NONE }),
        makeLiveTab({ tabId: 2, index: 1, title: "Doc 1", groupId: 10 }),
        makeLiveTab({ tabId: 3, index: 2, title: "Doc 2", groupId: 10 }),
        makeLiveTab({ tabId: 4, index: 3, title: "Orphan Group Tab", groupId: 999 }),
        makeLiveTab({ tabId: 5, index: 4, title: "Bug 1", groupId: 20 }),
      ];

      const ascEntries = buildSessionEntries(tabs, groupsById, "asc");
      expect(ascEntries).toEqual([
        { type: "tab", tab: tabs[0] },
        { type: "group", group: groupA, tabs: [tabs[1], tabs[2]] },
        { type: "tab", tab: tabs[3] },
        { type: "group", group: groupB, tabs: [tabs[4]] },
      ]);

      const descEntries = buildSessionEntries(tabs, groupsById, "desc");
      expect(descEntries).toEqual([
        { type: "group", group: groupB, tabs: [tabs[4]] },
        { type: "tab", tab: tabs[3] },
        { type: "group", group: groupA, tabs: [tabs[2], tabs[1]] },
        { type: "tab", tab: tabs[0] },
      ]);
    });
  });

  describe("Live browser tab and group actions", () => {
    it("focuses live tabs and updates group collapse and color", async () => {
      const tabsUpdateSpy = stubMethod(
        browser.tabs,
        "update",
        async (tabId: number, _props: Browser.tabs.UpdateProperties) =>
          makeBrowserTab({ id: tabId, active: true }),
      );
      const groupUpdateSpy = stubMethod(
        browser.tabGroups,
        "update",
        async (groupId: number, props: Browser.tabGroups.UpdateProperties) =>
          makeBrowserTabGroup({
            id: groupId,
            collapsed: props.collapsed ?? false,
            color: props.color ?? "grey",
          }),
      );

      await focusLiveTab(42);
      expect(tabsUpdateSpy).toHaveBeenCalledWith(42, { active: true });

      await toggleLiveTabGroupCollapsed(7, true);
      expect(groupUpdateSpy).toHaveBeenCalledWith(7, { collapsed: true });

      await updateLiveTabGroupColor(7, "orange");
      expect(groupUpdateSpy).toHaveBeenCalledWith(7, { color: "orange" });
    });

    it("deduplicates tab IDs on close and falls back per-tab when a tab is already closed", async () => {
      const removeSpy = stubMethod(browser.tabs, "remove", async (ids: number | number[]) => {
        if (Array.isArray(ids)) {
          throw new Error("No tab with id: 2");
        }
        if (ids === 2) {
          throw new Error("No tab with id: 2");
        }
      });

      const closed = await closeLiveTabs([1, 2, 1, -1, 3.5, 3]);
      expect(closed).toEqual([1, 3]);
      expect(removeSpy).toHaveBeenCalledWith([1, 2, 3]);
      expect(removeSpy).toHaveBeenCalledWith(1);
      expect(removeSpy).toHaveBeenCalledWith(2);
      expect(removeSpy).toHaveBeenCalledWith(3);
    });

    it("drops a live tab group by closing only non-pinned tabs", async () => {
      const removeSpy = stubMethod(browser.tabs, "remove", async () => undefined);
      const closed = await dropLiveTabGroup([
        makeLiveTab({ tabId: 10, pinned: true }),
        makeLiveTab({ tabId: 11, pinned: false }),
        makeLiveTab({ tabId: 12, pinned: false }),
      ]);

      expect(closed).toEqual([11, 12]);
      expect(removeSpy).toHaveBeenCalledWith([11, 12]);
    });
  });

  describe("Stashing live tabs & Chrome Tab Groups to workspace", () => {
    it("stashes a Chrome Tab Group preserving title & color, closing only non-pinned tabs", async () => {
      await saveWorkspace(makeWorkspace(), { preserveUpdatedAt: true, markPendingSync: false });
      const removeSpy = stubMethod(browser.tabs, "remove", async () => undefined);

      const group = makeLiveGroup({ groupId: 50, title: "Design Review", color: "pink" });
      const tabs = [
        makeLiveTab({
          tabId: 101,
          index: 1,
          title: "Second Tab",
          url: "https://two.example.com",
          groupId: 50,
        }),
        makeLiveTab({
          tabId: 100,
          index: 0,
          title: "Pinned First",
          url: "https://one.example.com",
          pinned: true,
          groupId: 50,
        }),
      ];

      const result = await stashChromeTabGroup({
        spaceId: "space-1",
        group,
        tabs,
        closeTabs: true,
        prepend: true,
      });

      expect(result).not.toBeNull();
      expect(result?.collection.name).toBe("Design Review");
      expect(result?.collection.color).toBe("pink");
      expect(result?.collection.items.map((item) => item.title)).toEqual([
        "Pinned First",
        "Second Tab",
      ]);
      expect(result?.closedTabIds).toEqual([101]);
      expect(removeSpy).toHaveBeenCalledWith([101]);

      const persisted = await getWorkspace();
      const spaceCollections = persisted.spaces[0]?.collections ?? [];
      expect(spaceCollections).toHaveLength(2);
      expect(spaceCollections[0]?.id).toBe(result?.collection.id);
    });

    it("falls back to timestamp name for untitled groups and respects closeTabs: false and keepOpen: true", async () => {
      await saveWorkspace(makeWorkspace(), { preserveUpdatedAt: true, markPendingSync: false });
      const removeSpy = stubMethod(browser.tabs, "remove", async () => undefined);

      const untitledGroup = makeLiveGroup({ title: "   ", color: "yellow" });
      const tab = makeLiveTab({ tabId: 201, url: "https://keep-open.example.com" });

      const keepBySetting = await stashChromeTabGroup({
        spaceId: "space-1",
        group: untitledGroup,
        tabs: [tab],
        closeTabs: false,
      });
      expect(keepBySetting?.collection.name).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
      expect(keepBySetting?.collection.color).toBe("yellow");
      expect(keepBySetting?.closedTabIds).toEqual([]);

      const keepByAltModifier = await stashChromeTabGroup({
        spaceId: "space-1",
        group: untitledGroup,
        tabs: [tab],
        closeTabs: true,
        keepOpen: true,
      });
      expect(keepByAltModifier?.closedTabIds).toEqual([]);
      expect(removeSpy).not.toHaveBeenCalled();
    });

    it("returns null without closing tabs when target space is missing or no saveable tabs exist", async () => {
      await saveWorkspace(makeWorkspace(), { preserveUpdatedAt: true, markPendingSync: false });
      const removeSpy = stubMethod(browser.tabs, "remove", async () => undefined);

      const missingSpace = await stashTabsAsCollection({
        spaceId: "does-not-exist",
        tabs: [makeLiveTab({ tabId: 301 })],
        closeTabs: true,
      });
      expect(missingSpace).toBeNull();

      const onlyExcluded = await stashTabsAsCollection({
        spaceId: "space-1",
        tabs: [makeLiveTab({ tabId: 302, url: "chrome://newtab/" })],
        closeTabs: true,
      });
      expect(onlyExcluded).toBeNull();

      expect(removeSpy).not.toHaveBeenCalled();
    });

    it("does NOT close live tabs if workspace persistence fails during stash", async () => {
      await saveWorkspace(makeWorkspace(), { preserveUpdatedAt: true, markPendingSync: false });
      const removeSpy = stubMethod(browser.tabs, "remove", async () => undefined);
      vi.spyOn(browser.storage.local, "set").mockRejectedValueOnce(new Error("QuotaExceededError"));

      await expect(
        stashChromeTabGroup({
          spaceId: "space-1",
          group: makeLiveGroup(),
          tabs: [makeLiveTab({ tabId: 401 })],
          closeTabs: true,
        }),
      ).rejects.toThrow("QuotaExceededError");

      expect(removeSpy).not.toHaveBeenCalled();
    });

    it("stashes a single live tab into a collection at targetIndex with pinned/keepOpen/persistence-failure safety", async () => {
      await saveWorkspace(makeWorkspace(), { preserveUpdatedAt: true, markPendingSync: false });
      const removeSpy = stubMethod(browser.tabs, "remove", async () => undefined);

      // Insert unpinned tab at index 0 with closeTabs: true.
      const normalResult = await stashLiveTabToCollection({
        spaceId: "space-1",
        collectionId: "col-1",
        tab: makeLiveTab({ tabId: 501, title: "Inserted First", url: "https://first.example.com" }),
        targetIndex: 0,
        closeTabs: true,
      });
      expect(normalResult?.closed).toBe(true);
      expect(removeSpy).toHaveBeenCalledWith([501]);

      // Pinned tab stays open even when closeTabs: true.
      const pinnedResult = await stashLiveTabToCollection({
        spaceId: "space-1",
        collectionId: "col-1",
        tab: makeLiveTab({
          tabId: 502,
          title: "Pinned",
          url: "https://pinned.example.com",
          pinned: true,
        }),
        closeTabs: true,
      });
      expect(pinnedResult?.closed).toBe(false);

      // keepOpen: true keeps unpinned tab open.
      const keepOpenResult = await stashLiveTabToCollection({
        spaceId: "space-1",
        collectionId: "col-1",
        tab: makeLiveTab({ tabId: 503, title: "Alt Drop", url: "https://alt.example.com" }),
        closeTabs: true,
        keepOpen: true,
      });
      expect(keepOpenResult?.closed).toBe(false);

      // Missing collection -> returns null and does not close.
      const missingCol = await stashLiveTabToCollection({
        spaceId: "space-1",
        collectionId: "missing-col",
        tab: makeLiveTab({ tabId: 504 }),
        closeTabs: true,
      });
      expect(missingCol).toBeNull();
      expect(removeSpy).toHaveBeenCalledTimes(1);

      // Verify insertion order in persisted collection.
      const workspace = await getWorkspace();
      const items = workspace.spaces[0]?.collections[0]?.items ?? [];
      expect(items.map((item) => item.title)).toEqual([
        "Inserted First",
        "Initial",
        "Pinned",
        "Alt Drop",
      ]);

      // Persistence failure must not close the tab.
      vi.spyOn(browser.storage.local, "set").mockRejectedValueOnce(
        new Error("Storage write failed"),
      );
      await expect(
        stashLiveTabToCollection({
          spaceId: "space-1",
          collectionId: "col-1",
          tab: makeLiveTab({ tabId: 505, url: "https://fail.example.com" }),
          closeTabs: true,
        }),
      ).rejects.toThrow("Storage write failed");
      expect(removeSpy).toHaveBeenCalledTimes(1);
    });

    it("sanitizes favicon and trims URL in liveTabToSavedTabItem", () => {
      const item = liveTabToSavedTabItem(
        makeLiveTab({
          title: "  ",
          url: "  https://docs.example.com  ",
          favIconUrl: `data:image/png;base64,${"Z".repeat(3000)}`,
        }),
        12345,
      );

      expect(item.type).toBe("tab");
      expect(item.url).toBe("https://docs.example.com");
      expect(item.title).toBe("https://docs.example.com");
      expect(item.createdAt).toBe(12345);
      expect("favIconUrl" in item).toBe(false);
    });
  });

  describe("Opening saved tabs and restoring collections as Chrome Tab Groups", () => {
    it("opens a saved tab in newtab, replace, and background modes and rejects disallowed URLs", async () => {
      const createSpy = stubMethod(
        browser.tabs,
        "create",
        async (_props: Browser.tabs.CreateProperties) => makeBrowserTab({ id: 701 }),
      );
      const updateSpy = stubMethod(browser.tabs, "update", async () => makeBrowserTab({ id: 702 }));

      const validTab: SavedTabItem = {
        id: "t1",
        type: "tab",
        title: "Docs",
        url: "https://docs.example.com",
        createdAt: 1,
      };

      expect(await openSavedTab(validTab, { openTabMode: "newtab" })).toBe(701);
      expect(createSpy).toHaveBeenLastCalledWith({
        url: "https://docs.example.com",
        active: true,
      });

      expect(await openSavedTab(validTab, { openTabMode: "replace", openInBackground: true })).toBe(
        701,
      );
      expect(createSpy).toHaveBeenLastCalledWith({
        url: "https://docs.example.com",
        active: false,
      });

      expect(await openSavedTab(validTab, { openTabMode: "replace", currentTabId: 702 })).toBe(702);
      expect(updateSpy).toHaveBeenLastCalledWith(702, { url: "https://docs.example.com" });

      expect(await openSavedTab(validTab, { openTabMode: "replace" })).toBe(702);
      expect(updateSpy).toHaveBeenLastCalledWith({ url: "https://docs.example.com" });

      const badTab: SavedTabItem = {
        id: "t-bad",
        type: "tab",
        title: "XSS",
        url: "javascript:alert(1)",
        createdAt: 1,
      };
      expect(await openSavedTab(badTab, { openTabMode: "newtab" })).toBeNull();
      expect(createSpy).toHaveBeenCalledTimes(2);
    });

    it("opens a collection as a colored Chrome Tab Group, skipping note items, and activates the first tab", async () => {
      let nextTabId = 900;
      const createSpy = stubMethod(
        browser.tabs,
        "create",
        async (props: Browser.tabs.CreateProperties) => {
          nextTabId += 1;
          return makeBrowserTab({ id: nextTabId, url: props.url, active: props.active });
        },
      );
      const groupSpy = stubMethod(
        browser.tabs,
        "group",
        async (_options: Browser.tabs.GroupOptions) => 555,
      );
      const groupUpdateSpy = stubMethod(
        browser.tabGroups,
        "update",
        async (groupId: number, props: Browser.tabGroups.UpdateProperties) =>
          makeBrowserTabGroup({
            id: groupId,
            title: props.title ?? "",
            color: props.color ?? "grey",
          }),
      );
      const tabUpdateSpy = stubMethod(browser.tabs, "update", async (tabId: number) =>
        makeBrowserTab({ id: tabId, active: true }),
      );

      const collection: Collection = {
        id: "col-mixed",
        name: "Frontend",
        color: "cyan",
        pinned: false,
        createdAt: 1,
        updatedAt: 1,
        items: [
          {
            id: "note-1",
            type: "note",
            title: "Checklist",
            content: "- Ship release",
            createdAt: 1,
            updatedAt: 1,
          },
          {
            id: "tab-1",
            type: "tab",
            title: "React",
            url: "https://react.dev",
            createdAt: 1,
          },
          {
            id: "tab-2",
            type: "tab",
            title: "Vite",
            url: "https://vite.dev",
            createdAt: 1,
          },
        ],
      };

      const result = await openCollectionTabs(collection, { openAsGroup: true });
      expect(result).toEqual({
        createdTabIds: [901, 902],
        openedItemIds: ["tab-1", "tab-2"],
        groupId: 555,
      });
      expect(createSpy).toHaveBeenNthCalledWith(1, { url: "https://react.dev", active: false });
      expect(createSpy).toHaveBeenNthCalledWith(2, { url: "https://vite.dev", active: false });
      expect(groupSpy).toHaveBeenCalledWith({ tabIds: [901, 902] });
      expect(groupUpdateSpy).toHaveBeenCalledWith(555, { title: "Frontend", color: "cyan" });
      expect(tabUpdateSpy).toHaveBeenCalledWith(901, { active: true });
    });

    it("supports openAsGroup: false, openInBackground: true, note-only no-op, and grouping failure fallback", async () => {
      let nextTabId = 1000;
      const createSpy = stubMethod(
        browser.tabs,
        "create",
        async (props: Browser.tabs.CreateProperties) => {
          nextTabId += 1;
          return makeBrowserTab({ id: nextTabId, url: props.url, active: props.active });
        },
      );
      const groupSpy = stubMethod(
        browser.tabs,
        "group",
        async (_options: Browser.tabs.GroupOptions) => 777,
      );
      const groupUpdateSpy = stubMethod(
        browser.tabGroups,
        "update",
        async (groupId: number, _props: Browser.tabGroups.UpdateProperties) =>
          makeBrowserTabGroup({ id: groupId }),
      );
      const tabUpdateSpy = stubMethod(browser.tabs, "update", async (tabId: number) =>
        makeBrowserTab({ id: tabId, active: true }),
      );

      // 1. Note-only collection is a no-op.
      const noteOnly: Collection = {
        id: "col-notes",
        name: "Notes",
        pinned: false,
        createdAt: 1,
        updatedAt: 1,
        items: [
          { id: "n1", type: "note", title: "Idea", content: "Text", createdAt: 1, updatedAt: 1 },
        ],
      };
      expect(await openCollectionTabs(noteOnly, { openAsGroup: true })).toEqual({
        createdTabIds: [],
        openedItemIds: [],
        groupId: null,
      });
      expect(createSpy).not.toHaveBeenCalled();

      // 2. openAsGroup: false skips grouping and activates first tab.
      const tabCollection: Collection = {
        id: "col-tabs",
        name: "Plain",
        pinned: false,
        createdAt: 1,
        updatedAt: 1,
        items: [
          { id: "t1", type: "tab", title: "A", url: "https://a.example.com", createdAt: 1 },
          { id: "t2", type: "tab", title: "B", url: "https://b.example.com", createdAt: 1 },
        ],
      };
      const ungroupedResult = await openCollectionTabs(tabCollection, { openAsGroup: false });
      expect(ungroupedResult).toEqual({
        createdTabIds: [1001, 1002],
        openedItemIds: ["t1", "t2"],
        groupId: null,
      });
      expect(groupSpy).not.toHaveBeenCalled();
      expect(tabUpdateSpy).toHaveBeenCalledWith(1001, { active: true });

      // 3. openInBackground: true groups without activating the first tab and omits undefined color.
      tabUpdateSpy.mockClear();
      const bgResult = await openCollectionTabs(tabCollection, {
        openAsGroup: true,
        openInBackground: true,
      });
      expect(bgResult).toEqual({
        createdTabIds: [1003, 1004],
        openedItemIds: ["t1", "t2"],
        groupId: 777,
      });
      expect(groupUpdateSpy).toHaveBeenCalledWith(777, { title: "Plain" });
      expect(tabUpdateSpy).not.toHaveBeenCalled();

      // 4. Grouping error degrades gracefully and still activates first tab.
      groupSpy.mockRejectedValueOnce(new Error("Tab grouping unavailable"));
      const fallbackResult = await openCollectionTabs(tabCollection, { openAsGroup: true });
      expect(fallbackResult).toEqual({
        createdTabIds: [1005, 1006],
        openedItemIds: ["t1", "t2"],
        groupId: null,
      });
      expect(tabUpdateSpy).toHaveBeenCalledWith(1005, { active: true });

      // 5. Partial tabs.create failure still opens remaining tabs and groups created tabs.
      const threeTabCollection: Collection = {
        ...tabCollection,
        items: [
          { id: "t1", type: "tab", title: "A", url: "https://a.example.com", createdAt: 1 },
          { id: "t2", type: "tab", title: "Bad", url: "file:///blocked.html", createdAt: 1 },
          { id: "t3", type: "tab", title: "C", url: "https://c.example.com", createdAt: 1 },
        ],
      };
      createSpy.mockImplementationOnce(async (props: Browser.tabs.CreateProperties) => {
        nextTabId += 1;
        return makeBrowserTab({ id: nextTabId, url: props.url, active: props.active });
      });
      createSpy.mockRejectedValueOnce(new Error("Cannot open file URL"));
      createSpy.mockImplementationOnce(async (props: Browser.tabs.CreateProperties) => {
        nextTabId += 1;
        return makeBrowserTab({ id: nextTabId, url: props.url, active: props.active });
      });

      const partialResult = await openCollectionTabs(threeTabCollection, { openAsGroup: true });
      expect(partialResult).toEqual({
        createdTabIds: [1007, 1008],
        openedItemIds: ["t1", "t3"],
        groupId: 777,
      });
      expect(groupSpy).toHaveBeenLastCalledWith({ tabIds: [1007, 1008] });
    });
  });

  describe("Live tab event subscriptions", () => {
    it("registers and cleans up all browser.tabs and browser.tabGroups listeners with zero leaks", async () => {
      const tabsMoved = mockBrowserEvent(browser.tabs.onMoved);
      const tabsAttached = mockBrowserEvent(browser.tabs.onAttached);
      const tabsDetached = mockBrowserEvent(browser.tabs.onDetached);
      const tabsReplaced = mockBrowserEvent(browser.tabs.onReplaced);
      const groupCreated = mockBrowserEvent(browser.tabGroups.onCreated);
      const groupUpdated = mockBrowserEvent(browser.tabGroups.onUpdated);
      const groupRemoved = mockBrowserEvent(browser.tabGroups.onRemoved);

      const onEvent = vi.fn();
      const unsubscribe = subscribeLiveTabEvents(onEvent);

      await fakeBrowser.tabs.onCreated.trigger(makeBrowserTab({ id: 1 }));
      await fakeBrowser.tabs.onRemoved.trigger(1, { windowId: 10, isWindowClosing: false });
      await fakeBrowser.tabs.onUpdated.trigger(
        1,
        { status: "complete" },
        makeBrowserTab({ id: 1 }),
      );
      tabsMoved.trigger(1, { windowId: 10, fromIndex: 0, toIndex: 1 });
      tabsAttached.trigger(1, { newWindowId: 10, newPosition: 0 });
      tabsDetached.trigger(1, { oldWindowId: 10, oldPosition: 0 });
      tabsReplaced.trigger(2, 1);
      await fakeBrowser.tabs.onActivated.trigger({ tabId: 1, windowId: 10 });
      groupCreated.trigger(makeBrowserTabGroup());
      groupUpdated.trigger(makeBrowserTabGroup());
      groupRemoved.trigger(makeBrowserTabGroup());

      expect(onEvent).toHaveBeenCalledTimes(11);
      expect(tabsMoved.listeners.size).toBe(1);
      expect(tabsAttached.listeners.size).toBe(1);
      expect(tabsDetached.listeners.size).toBe(1);
      expect(tabsReplaced.listeners.size).toBe(1);
      expect(groupCreated.listeners.size).toBe(1);
      expect(groupUpdated.listeners.size).toBe(1);
      expect(groupRemoved.listeners.size).toBe(1);

      unsubscribe();

      expect(tabsMoved.listeners.size).toBe(0);
      expect(tabsAttached.listeners.size).toBe(0);
      expect(tabsDetached.listeners.size).toBe(0);
      expect(tabsReplaced.listeners.size).toBe(0);
      expect(groupCreated.listeners.size).toBe(0);
      expect(groupUpdated.listeners.size).toBe(0);
      expect(groupRemoved.listeners.size).toBe(0);

      await fakeBrowser.tabs.onCreated.trigger(makeBrowserTab({ id: 2 }));
      await fakeBrowser.tabs.onActivated.trigger({ tabId: 2, windowId: 10 });
      expect(onEvent).toHaveBeenCalledTimes(11);
    });
  });
});

describe("MV3 background worker handlers", () => {
  beforeEach(async () => {
    fakeBrowser.reset();
    vi.restoreAllMocks();
    await resetPendingSyncRetryCount();
  });

  afterEach(() => {
    restoreStubbedMethods();
  });

  describe("Dashboard navigation and command handling", () => {
    it("recognizes extension newtab.html URLs and native Chromium newtab URLs", () => {
      const extensionNewTab = browser.runtime.getURL("/newtab.html");

      expect(isDashboardTabUrl(extensionNewTab)).toBe(true);
      expect(isDashboardTabUrl(`${extensionNewTab}?space=1`)).toBe(true);
      expect(isDashboardTabUrl(`${extensionNewTab}#top`)).toBe(true);
      expect(isDashboardTabUrl("chrome://newtab/")).toBe(true);
      expect(isDashboardTabUrl("chrome://newtab")).toBe(true);
      expect(isDashboardTabUrl("edge://newtab/")).toBe(true);
      expect(isDashboardTabUrl("brave://newtab/")).toBe(true);

      expect(isDashboardTabUrl("https://example.com")).toBe(false);
      expect(isDashboardTabUrl("chrome://settings/")).toBe(false);
      expect(isDashboardTabUrl("")).toBe(false);

      // Uses pendingUrl when present so navigating-away tabs are not hijacked.
      expect(isDashboardTab({ url: "", pendingUrl: "chrome://newtab/" })).toBe(true);
      expect(isDashboardTab({ url: "chrome://newtab/", pendingUrl: "https://example.com" })).toBe(
        false,
      );
    });

    it("focuses existing dashboard tabs (extension URL or native newtab URL) or opens a new tab", async () => {
      const extensionNewTab = browser.runtime.getURL("/newtab.html");
      const querySpy = stubMethod(
        browser.tabs,
        "query",
        async (): Promise<Browser.tabs.Tab[]> => [],
      );
      const updateSpy = stubMethod(browser.tabs, "update", async (tabId: number) =>
        makeBrowserTab({ id: tabId, active: true }),
      );
      const createSpy = stubMethod(browser.tabs, "create", async () =>
        makeBrowserTab({ id: 99, active: true }),
      );

      // 1. Existing extension newtab.html tab -> focus it.
      querySpy.mockResolvedValueOnce([
        makeBrowserTab({ id: 1, url: "https://example.com", active: true }),
        makeBrowserTab({ id: 2, url: extensionNewTab, active: false }),
      ]);
      await focusOrOpenDashboard();
      expect(updateSpy).toHaveBeenCalledWith(2, { active: true });
      expect(createSpy).not.toHaveBeenCalled();

      // 2. Existing chrome://newtab/ via pendingUrl -> focus it.
      updateSpy.mockClear();
      querySpy.mockResolvedValueOnce([
        makeBrowserTab({ id: 1, url: "https://example.com", active: true }),
        makeBrowserTab({ id: 3, url: "", pendingUrl: "chrome://newtab/", active: false }),
      ]);
      await focusOrOpenDashboard();
      expect(updateSpy).toHaveBeenCalledWith(3, { active: true });
      expect(createSpy).not.toHaveBeenCalled();

      // 3. Existing edge://newtab/ -> focus it.
      updateSpy.mockClear();
      querySpy.mockResolvedValueOnce([
        makeBrowserTab({ id: 4, url: "edge://newtab/", active: false }),
      ]);
      await focusOrOpenDashboard();
      expect(updateSpy).toHaveBeenCalledWith(4, { active: true });

      // 4. No existing dashboard tab -> create new extension dashboard tab.
      updateSpy.mockClear();
      querySpy.mockResolvedValueOnce([
        makeBrowserTab({ id: 1, url: "https://example.com", active: true }),
      ]);
      await focusOrOpenDashboard();
      expect(updateSpy).not.toHaveBeenCalled();
      expect(querySpy).toHaveBeenLastCalledWith({ lastFocusedWindow: true });
      expect(createSpy).toHaveBeenCalledWith({ url: extensionNewTab, active: true });

      // 5. Existing tab closed mid-race -> falls back to creating a new tab in the requested window.
      createSpy.mockClear();
      querySpy.mockResolvedValueOnce([
        makeBrowserTab({ id: 5, windowId: 42, url: "brave://newtab/", active: false }),
      ]);
      updateSpy.mockRejectedValueOnce(new Error("No tab with id: 5"));
      await focusOrOpenDashboard(42);
      expect(querySpy).toHaveBeenLastCalledWith({ windowId: 42 });
      expect(createSpy).toHaveBeenCalledWith({ url: extensionNewTab, active: true, windowId: 42 });
    });

    it("wires toolbar click and open-dashboard / focus-dashboard commands with invoking windowId", async () => {
      const extensionNewTab = browser.runtime.getURL("/newtab.html");
      const commandEvent = mockBrowserEvent(browser.commands.onCommand);
      const querySpy = stubMethod(browser.tabs, "query", async () => [
        makeBrowserTab({ id: 12, windowId: 77, url: "chrome://newtab/" }),
      ]);
      const updateSpy = stubMethod(browser.tabs, "update", async () =>
        makeBrowserTab({ id: 12, active: true }),
      );
      const createSpy = stubMethod(browser.tabs, "create", async () =>
        makeBrowserTab({ id: 13, active: true }),
      );

      const cleanup = registerBackgroundListeners();
      try {
        await fakeBrowser.action.onClicked.trigger(makeBrowserTab({ id: 1, windowId: 77 }));
        await flushMicrotasks();
        expect(querySpy).toHaveBeenCalledWith({ windowId: 77 });
        expect(updateSpy).toHaveBeenCalledWith(12, { active: true });

        commandEvent.trigger(COMMAND_OPEN_DASHBOARD, makeBrowserTab({ id: 1, windowId: 77 }));
        await flushMicrotasks();
        expect(createSpy).toHaveBeenCalledWith({
          url: extensionNewTab,
          active: true,
          windowId: 77,
        });

        updateSpy.mockClear();
        commandEvent.trigger(COMMAND_FOCUS_DASHBOARD, makeBrowserTab({ id: 1, windowId: 77 }));
        await flushMicrotasks();
        expect(updateSpy).toHaveBeenCalledWith(12, { active: true });

        // Direct openNewDashboardTab and handleCommand unknown command safety.
        createSpy.mockClear();
        await openNewDashboardTab();
        expect(createSpy).toHaveBeenCalledWith({ url: extensionNewTab, active: true });

        createSpy.mockClear();
        updateSpy.mockClear();
        await handleCommand("unknown-command");
        expect(createSpy).not.toHaveBeenCalled();
        expect(updateSpy).not.toHaveBeenCalled();
      } finally {
        cleanup();
      }

      expect(commandEvent.listeners.size).toBe(0);
    });
  });

  describe("chrome.alarms pending-sync fallback", () => {
    it("schedules, preserves, and clears the pending-sync alarm via reconcilePendingSyncAlarm and storage/lifecycle events", async () => {
      mockBrowserEvent(browser.commands.onCommand);
      const cleanup = registerBackgroundListeners();

      try {
        // Initially disabled -> no alarm.
        expect(await reconcilePendingSyncAlarm()).toBe(false);
        expect(await browser.alarms.get(PENDING_SYNC_ALARM_NAME)).toBeUndefined();

        // Becoming eligible via storage update creates the 1-minute alarm.
        const createSpy = vi.spyOn(browser.alarms, "create");
        await updateSyncSettings({
          autoSync: true,
          githubToken: "ghp_valid",
          pendingSync: true,
        });
        await flushMicrotasks();

        expect(createSpy).toHaveBeenCalledWith(PENDING_SYNC_ALARM_NAME, {
          delayInMinutes: PENDING_SYNC_DELAY_MINUTES,
        });
        expect(await browser.alarms.get(PENDING_SYNC_ALARM_NAME)).toBeDefined();

        // Reconciling when alarm already exists does NOT recreate it.
        createSpy.mockClear();
        expect(await reconcilePendingSyncAlarm()).toBe(true);
        expect(createSpy).not.toHaveBeenCalled();

        // Clearing pendingSync removes the alarm automatically.
        await updateSyncSettings({ pendingSync: false });
        await flushMicrotasks();
        expect(await browser.alarms.get(PENDING_SYNC_ALARM_NAME)).toBeUndefined();

        // Non-local storage area updates are ignored.
        await browser.storage.sync.set({
          [STORAGE_KEYS.SYNC]: {
            githubToken: "ghp_valid",
            gistId: null,
            autoSync: true,
            pendingSync: true,
            lastSyncedAt: null,
            lastSyncError: null,
          },
        });
        await flushMicrotasks();
        expect(await browser.alarms.get(PENDING_SYNC_ALARM_NAME)).toBeUndefined();

        // Startup and installed lifecycle hooks restore missing alarms for pending syncs.
        await browser.storage.local.set({
          [STORAGE_KEYS.SYNC]: {
            githubToken: "ghp_valid",
            gistId: null,
            autoSync: true,
            pendingSync: true,
            lastSyncedAt: null,
            lastSyncError: null,
          },
        });
        await browser.alarms.clear(PENDING_SYNC_ALARM_NAME);
        await fakeBrowser.runtime.onStartup.trigger();
        await flushMicrotasks();
        expect(await browser.alarms.get(PENDING_SYNC_ALARM_NAME)).toBeDefined();

        await browser.alarms.clear(PENDING_SYNC_ALARM_NAME);
        await fakeBrowser.runtime.onInstalled.trigger({
          reason: "update",
          previousVersion: "0.0.9",
        });
        await flushMicrotasks();
        expect(await browser.alarms.get(PENDING_SYNC_ALARM_NAME)).toBeDefined();
      } finally {
        cleanup();
      }
    });

    it("executes autoSyncWithGist when the pending-sync alarm fires and clears the alarm on success", async () => {
      mockBrowserEvent(browser.commands.onCommand);

      const localWorkspace = makeWorkspace({ updatedAt: 5000 });
      await saveWorkspace(localWorkspace, { preserveUpdatedAt: true, markPendingSync: false });
      await updateSyncSettings({
        autoSync: true,
        githubToken: "ghp_secret",
        gistId: "gist-bg-1",
        pendingSync: true,
      });

      const fetchImpl: typeof fetch = async (input, init) => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        const method = (init?.method ?? "GET").toUpperCase();
        if (method === "GET" && url === `${GIST_API_BASE}/gist-bg-1`) {
          return new Response(
            JSON.stringify({
              id: "gist-bg-1",
              public: false,
              files: {
                [GIST_SYNC_FILENAME]: {
                  content: serializeWorkspace(makeWorkspace({ updatedAt: 2000 })),
                },
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (method === "PATCH" && url === `${GIST_API_BASE}/gist-bg-1`) {
          return new Response(JSON.stringify({ id: "gist-bg-1" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        throw new Error(`Unexpected request: ${method} ${url}`);
      };

      const cleanup = registerBackgroundListeners({ syncOptions: { fetchImpl } });
      try {
        // Unrelated alarm is ignored.
        await fakeBrowser.alarms.onAlarm.trigger({
          name: "other-alarm",
          scheduledTime: Date.now(),
          persistAcrossSessions: true,
        });
        await flushMicrotasks();
        expect((await getSyncSettings()).pendingSync).toBe(true);

        // Pending-sync alarm runs autoSyncWithGist and clears pendingSync + alarm.
        await fakeBrowser.alarms.onAlarm.trigger({
          name: PENDING_SYNC_ALARM_NAME,
          scheduledTime: Date.now(),
          persistAcrossSessions: true,
        });
        await flushMicrotasks();

        const sync = await getSyncSettings();
        expect(sync.pendingSync).toBe(false);
        expect(sync.lastSyncError).toBeNull();
        expect(await browser.alarms.get(PENDING_SYNC_ALARM_NAME)).toBeUndefined();
      } finally {
        cleanup();
      }
    });

    it("arms a pre-I/O fallback alarm, bounds transient retries, and stops on 4xx/non-retryable errors", async () => {
      mockBrowserEvent(browser.commands.onCommand);
      const cleanup = registerBackgroundListeners();

      try {
        await saveWorkspace(makeWorkspace({ updatedAt: 5000 }), {
          preserveUpdatedAt: true,
          markPendingSync: false,
        });
        await updateSyncSettings({
          autoSync: true,
          githubToken: "ghp_secret",
          gistId: "gist-retry",
          pendingSync: true,
        });
        await flushMicrotasks();

        const retryableCases: Array<{ label: string; fetchImpl: typeof fetch }> = [
          {
            label: "NETWORK_ERROR",
            fetchImpl: () => Promise.reject(new TypeError("Offline")),
          },
          {
            label: "RATE_LIMITED",
            fetchImpl: async () =>
              new Response(JSON.stringify({ message: "Rate limit" }), {
                status: 429,
                headers: { "Content-Type": "application/json" },
              }),
          },
          {
            label: "API_ERROR_500",
            fetchImpl: async () =>
              new Response(JSON.stringify({ message: "Server error" }), {
                status: 500,
                headers: { "Content-Type": "application/json" },
              }),
          },
        ];

        const createSpy = vi.spyOn(browser.alarms, "create");
        for (const testCase of retryableCases) {
          await resetPendingSyncRetryCount();
          await browser.alarms.clear(PENDING_SYNC_ALARM_NAME);
          createSpy.mockClear();

          await handlePendingSyncAlarm(
            { name: PENDING_SYNC_ALARM_NAME },
            { syncOptions: { fetchImpl: testCase.fetchImpl } },
          );
          await flushMicrotasks();

          expect(createSpy, testCase.label).toHaveBeenCalledWith(PENDING_SYNC_ALARM_NAME, {
            delayInMinutes: PENDING_SYNC_RETRY_DELAY_MINUTES,
          });
          expect(await browser.alarms.get(PENDING_SYNC_ALARM_NAME), testCase.label).toBeDefined();
        }

        // Pre-I/O safety alarm is already armed while network sync is in flight.
        await resetPendingSyncRetryCount();
        await browser.alarms.clear(PENDING_SYNC_ALARM_NAME);
        let alarmPresentDuringFetch = false;
        await handlePendingSyncAlarm(
          { name: PENDING_SYNC_ALARM_NAME },
          {
            runAutoSync: async () => {
              alarmPresentDuringFetch =
                (await browser.alarms.get(PENDING_SYNC_ALARM_NAME)) !== undefined;
              await updateSyncSettings({ pendingSync: false });
              return {
                action: "pushed",
                workspace: makeWorkspace({ updatedAt: 5000 }),
                gistId: "gist-retry",
              };
            },
          },
        );
        expect(alarmPresentDuringFetch).toBe(true);
        expect(await browser.alarms.get(PENDING_SYNC_ALARM_NAME)).toBeUndefined();

        // Transient retries stop once MAX_PENDING_SYNC_RETRIES is exceeded.
        await updateSyncSettings({ pendingSync: true });
        await resetPendingSyncRetryCount();
        for (let attempt = 1; attempt <= MAX_PENDING_SYNC_RETRIES + 1; attempt += 1) {
          await browser.alarms.clear(PENDING_SYNC_ALARM_NAME);
          await handlePendingSyncAlarm(
            { name: PENDING_SYNC_ALARM_NAME },
            {
              syncOptions: {
                fetchImpl: () => Promise.reject(new TypeError("Still offline")),
              },
            },
          );
          await flushMicrotasks();

          const scheduled = await browser.alarms.get(PENDING_SYNC_ALARM_NAME);
          if (attempt <= MAX_PENDING_SYNC_RETRIES) {
            expect(scheduled, `attempt ${attempt}`).toBeDefined();
          } else {
            expect(scheduled, `attempt ${attempt} exceeds retry cap`).toBeUndefined();
          }
        }

        const nonRetryableErrors: GistSyncError[] = [
          new GistSyncError("AUTH_ERROR", "Bad credentials", { status: 401 }),
          new GistSyncError("MISSING_TOKEN", "Missing token"),
          new GistSyncError("INVALID_PAYLOAD", "Malformed payload"),
          new GistSyncError("API_ERROR", "Validation failed", { status: 422 }),
        ];

        for (const err of nonRetryableErrors) {
          await resetPendingSyncRetryCount();
          await browser.alarms.clear(PENDING_SYNC_ALARM_NAME);

          await handlePendingSyncAlarm(
            { name: PENDING_SYNC_ALARM_NAME },
            {
              runAutoSync: async () => {
                await updateSyncSettings({ lastSyncError: err.message });
                throw err;
              },
            },
          );
          await flushMicrotasks();

          expect(await browser.alarms.get(PENDING_SYNC_ALARM_NAME), err.message).toBeUndefined();
        }

        // Updating the GitHub token after an AUTH_ERROR resets retry count and re-arms the 1-minute alarm.
        createSpy.mockClear();
        await updateSyncSettings({ githubToken: "ghp_fresh_valid_token" });
        await flushMicrotasks();
        expect(createSpy).toHaveBeenCalledWith(PENDING_SYNC_ALARM_NAME, {
          delayInMinutes: PENDING_SYNC_DELAY_MINUTES,
        });
      } finally {
        cleanup();
      }
    });

    it("skips autoSyncWithGist on alarm when autoSync is disabled, pendingSync is false, or token is blank", async () => {
      const runAutoSync = vi.fn();

      await updateSyncSettings({ autoSync: false, githubToken: "ghp_secret", pendingSync: true });
      await handlePendingSyncAlarm({ name: PENDING_SYNC_ALARM_NAME }, { runAutoSync });

      await updateSyncSettings({ autoSync: true, githubToken: "   ", pendingSync: true });
      await handlePendingSyncAlarm({ name: PENDING_SYNC_ALARM_NAME }, { runAutoSync });

      await updateSyncSettings({ autoSync: true, githubToken: "ghp_secret", pendingSync: false });
      await handlePendingSyncAlarm({ name: PENDING_SYNC_ALARM_NAME }, { runAutoSync });

      expect(runAutoSync).not.toHaveBeenCalled();
    });

    it("reschedules a 1-minute alarm if a mid-flight edit keeps pendingSync true after sync completes", async () => {
      await updateSyncSettings({
        autoSync: true,
        githubToken: "ghp_secret",
        pendingSync: true,
      });

      const createSpy = vi.spyOn(browser.alarms, "create");
      await handlePendingSyncAlarm(
        { name: PENDING_SYNC_ALARM_NAME },
        {
          runAutoSync: async () => ({
            action: "pushed",
            workspace: makeWorkspace({ updatedAt: 6000 }),
            gistId: "gist-1",
          }),
        },
      );

      expect(createSpy).toHaveBeenCalledWith(PENDING_SYNC_ALARM_NAME, {
        delayInMinutes: PENDING_SYNC_DELAY_MINUTES,
      });
    });
  });
});
