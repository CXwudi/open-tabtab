import { useCallback, useEffect, useRef, useState } from "react";
import { browser } from "wxt/browser";
import {
  type LiveTab,
  type LiveTabGroup,
  closeLiveTabs,
  dropLiveTabGroup,
  focusLiveTab,
  queryCurrentWindowSession,
  toggleLiveTabGroupCollapsed,
  updateLiveTabGroupColor,
} from "@/services/tab-groups";
import type { ChromeGroupColor } from "@/types/schema";

export const LIVE_TABS_REFRESH_DEBOUNCE_MS = 40;

export interface UseLiveTabsOptions {
  showPinnedTabs?: boolean;
}

export interface UseLiveTabsResult {
  tabs: LiveTab[];
  groupsById: Record<number, LiveTabGroup>;
  loading: boolean;
  refresh: () => Promise<void>;
  focusTab: (tabId: number) => Promise<void>;
  closeTabs: (tabIds: readonly number[]) => Promise<number[]>;
  toggleGroupCollapsed: (groupId: number, collapsed: boolean) => Promise<void>;
  updateGroupColor: (groupId: number, color: ChromeGroupColor) => Promise<void>;
  dropGroup: (tabs: readonly LiveTab[]) => Promise<number[]>;
}

export function subscribeLiveTabEvents(onEvent: () => void): () => void {
  const handleEvent = () => {
    onEvent();
  };

  browser.tabs.onCreated.addListener(handleEvent);
  browser.tabs.onRemoved.addListener(handleEvent);
  browser.tabs.onUpdated.addListener(handleEvent);
  browser.tabs.onMoved.addListener(handleEvent);
  browser.tabs.onAttached.addListener(handleEvent);
  browser.tabs.onDetached.addListener(handleEvent);
  browser.tabs.onActivated.addListener(handleEvent);
  const hasOnReplaced = typeof browser.tabs.onReplaced?.addListener === "function";
  if (hasOnReplaced) {
    browser.tabs.onReplaced.addListener(handleEvent);
  }

  const tabGroupsApi = browser.tabGroups;
  const hasTabGroupListeners =
    typeof tabGroupsApi?.onCreated?.addListener === "function" &&
    typeof tabGroupsApi?.onUpdated?.addListener === "function" &&
    typeof tabGroupsApi?.onRemoved?.addListener === "function";

  if (hasTabGroupListeners) {
    tabGroupsApi.onCreated.addListener(handleEvent);
    tabGroupsApi.onUpdated.addListener(handleEvent);
    tabGroupsApi.onRemoved.addListener(handleEvent);
  }

  return () => {
    browser.tabs.onCreated.removeListener(handleEvent);
    browser.tabs.onRemoved.removeListener(handleEvent);
    browser.tabs.onUpdated.removeListener(handleEvent);
    browser.tabs.onMoved.removeListener(handleEvent);
    browser.tabs.onAttached.removeListener(handleEvent);
    browser.tabs.onDetached.removeListener(handleEvent);
    browser.tabs.onActivated.removeListener(handleEvent);
    if (hasOnReplaced) {
      browser.tabs.onReplaced.removeListener(handleEvent);
    }

    if (hasTabGroupListeners) {
      tabGroupsApi.onCreated.removeListener(handleEvent);
      tabGroupsApi.onUpdated.removeListener(handleEvent);
      tabGroupsApi.onRemoved.removeListener(handleEvent);
    }
  };
}

/**
 * React hook tracking live tabs and native Chrome Tab Groups in the current browser window.
 * Coalesces bursty `chrome.tabs` / `chrome.tabGroups` events (40ms debounce), guards out-of-order
 * async refreshes with a monotonic request ID, and cleans up all listeners and timers on unmount.
 */
export function useLiveTabs(options?: UseLiveTabsOptions): UseLiveTabsResult {
  const showPinnedTabs = options?.showPinnedTabs ?? true;

  const [tabs, setTabs] = useState<LiveTab[]>([]);
  const [groupsById, setGroupsById] = useState<Record<number, LiveTabGroup>>({});
  const [loading, setLoading] = useState(true);

  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearScheduledRefresh = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }, []);

  const refresh = useCallback(async (): Promise<void> => {
    clearScheduledRefresh();
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;

    try {
      const snapshot = await queryCurrentWindowSession({ showPinnedTabs });
      if (!mountedRef.current || requestId !== requestIdRef.current) {
        return;
      }
      setTabs(snapshot.tabs);
      setGroupsById(snapshot.groupsById);
    } catch {
      // Ignore transient query errors while a browser window is closing.
    } finally {
      if (mountedRef.current && requestId === requestIdRef.current) {
        setLoading(false);
      }
    }
  }, [clearScheduledRefresh, showPinnedTabs]);

  const scheduleRefresh = useCallback(() => {
    clearScheduledRefresh();
    if (!mountedRef.current) {
      return;
    }
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      void refresh();
    }, LIVE_TABS_REFRESH_DEBOUNCE_MS);
  }, [clearScheduledRefresh, refresh]);

  useEffect(() => {
    mountedRef.current = true;
    const unsubscribe = subscribeLiveTabEvents(scheduleRefresh);

    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    void queryCurrentWindowSession({ showPinnedTabs })
      .then((snapshot) => {
        if (!mountedRef.current || requestId !== requestIdRef.current) {
          return;
        }
        setTabs(snapshot.tabs);
        setGroupsById(snapshot.groupsById);
      })
      .catch(() => {
        // Ignore transient query errors while a browser window is closing.
      })
      .finally(() => {
        if (mountedRef.current && requestId === requestIdRef.current) {
          setLoading(false);
        }
      });

    return () => {
      mountedRef.current = false;
      requestIdRef.current += 1;
      clearScheduledRefresh();
      unsubscribe();
    };
  }, [clearScheduledRefresh, scheduleRefresh, showPinnedTabs]);

  const focusTab = useCallback(async (tabId: number): Promise<void> => {
    await focusLiveTab(tabId);
  }, []);

  const closeTabs = useCallback(
    async (tabIds: readonly number[]): Promise<number[]> => {
      const closed = await closeLiveTabs(tabIds);
      if (closed.length > 0) {
        scheduleRefresh();
      }
      return closed;
    },
    [scheduleRefresh],
  );

  const toggleGroupCollapsed = useCallback(
    async (groupId: number, collapsed: boolean): Promise<void> => {
      await toggleLiveTabGroupCollapsed(groupId, collapsed);
      scheduleRefresh();
    },
    [scheduleRefresh],
  );

  const updateGroupColor = useCallback(
    async (groupId: number, color: ChromeGroupColor): Promise<void> => {
      await updateLiveTabGroupColor(groupId, color);
      scheduleRefresh();
    },
    [scheduleRefresh],
  );

  const dropGroup = useCallback(
    async (groupTabs: readonly LiveTab[]): Promise<number[]> => {
      const closed = await dropLiveTabGroup(groupTabs);
      if (closed.length > 0) {
        scheduleRefresh();
      }
      return closed;
    },
    [scheduleRefresh],
  );

  return {
    tabs,
    groupsById,
    loading,
    refresh,
    focusTab,
    closeTabs,
    toggleGroupCollapsed,
    updateGroupColor,
    dropGroup,
  };
}
