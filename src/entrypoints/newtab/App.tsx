import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  WorkbenchLayout,
  type WorkbenchNavigationRequest,
} from "@/components/layout/WorkbenchLayout";
import { SearchDialog } from "@/components/search/SearchDialog";
import { SettingsDialog } from "@/components/settings/SettingsDialog";
import { SyncDialog } from "@/components/settings/SyncDialog";
import { useLiveTabs } from "@/hooks/useLiveTabs";
import { useSettings } from "@/hooks/useSettings";
import { useWorkspace } from "@/hooks/useWorkspace";
import type { SavedNoteItem, Space, ThemeMode } from "@/types/schema";

type ActivePanel = "search" | "settings" | "sync" | null;

function useThemeEffect(theme: ThemeMode): void {
  useEffect(() => {
    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");

    const applyTheme = () => {
      const isDark = theme === "dark" || (theme === "system" && mediaQuery.matches);
      document.documentElement.classList.toggle("dark", isDark);
    };

    applyTheme();
    mediaQuery.addEventListener("change", applyTheme);
    return () => {
      mediaQuery.removeEventListener("change", applyTheme);
    };
  }, [theme]);
}

const FALLBACK_SPACE: Space = {
  id: "default-space",
  name: "My Space",
  icon: "compass",
  createdAt: 0,
  updatedAt: 0,
  collections: [],
};

/**
 * Root New Tab dashboard component coordinating persisted workspace state,
 * user settings, live browser tabs/groups, theme synchronization, active
 * Space resolution, and global Search / Settings / Sync modals.
 */
export default function App() {
  const workspaceState = useWorkspace();
  const settingsState = useSettings();
  const liveTabsState = useLiveTabs({
    showPinnedTabs: settingsState.settings.showPinnedTabs,
  });

  const [selectedSpaceId, setSelectedSpaceId] = useState<string | null>(null);
  const [activePanel, setActivePanel] = useState<ActivePanel>(null);
  const [navigationRequest, setNavigationRequest] = useState<WorkbenchNavigationRequest | null>(
    null,
  );
  const creatingFallbackSpaceRef = useRef(false);
  const healingSpaceIdRef = useRef<string | null>(null);
  const navigationSeqRef = useRef(0);

  const { addSpace } = workspaceState;
  const { expandCollection, updateSettings } = settingsState;

  useThemeEffect(settingsState.settings.theme);

  const { spaces } = workspaceState.workspace;
  const persistedSpaceId = settingsState.settings.lastActiveSpaceId;

  useEffect(() => {
    if (workspaceState.loading || spaces.length > 0 || creatingFallbackSpaceRef.current) {
      return;
    }
    creatingFallbackSpaceRef.current = true;
    void addSpace("My Space", "compass")
      .catch(() => undefined)
      .finally(() => {
        creatingFallbackSpaceRef.current = false;
      });
  }, [addSpace, spaces.length, workspaceState.loading]);

  const activeSpace = useMemo(() => {
    if (selectedSpaceId) {
      const selectedMatch = spaces.find((space) => space.id === selectedSpaceId);
      if (selectedMatch) {
        return selectedMatch;
      }
    }
    if (persistedSpaceId) {
      const persistedMatch = spaces.find((space) => space.id === persistedSpaceId);
      if (persistedMatch) {
        return persistedMatch;
      }
    }
    return spaces[0] ?? FALLBACK_SPACE;
  }, [persistedSpaceId, selectedSpaceId, spaces]);

  // Only heal persisted lastActiveSpaceId when it is missing or references a deleted Space.
  // Avoid syncing arbitrary local tab switches back to storage so two open dashboards never ping-pong.
  useEffect(() => {
    if (workspaceState.loading || settingsState.loading || spaces.length === 0) {
      return;
    }

    const persistedExists =
      persistedSpaceId !== null && spaces.some((space) => space.id === persistedSpaceId);
    if (persistedExists) {
      healingSpaceIdRef.current = null;
      return;
    }

    if (healingSpaceIdRef.current === activeSpace.id) {
      return;
    }
    healingSpaceIdRef.current = activeSpace.id;
    void updateSettings({ lastActiveSpaceId: activeSpace.id }).catch(() => {
      if (healingSpaceIdRef.current === activeSpace.id) {
        healingSpaceIdRef.current = null;
      }
    });
  }, [
    activeSpace.id,
    persistedSpaceId,
    settingsState.loading,
    spaces,
    updateSettings,
    workspaceState.loading,
  ]);

  const handleSelectSpace = useCallback(
    (spaceId: string) => {
      setSelectedSpaceId(spaceId);
      if (persistedSpaceId !== spaceId) {
        void updateSettings({ lastActiveSpaceId: spaceId }).catch(() => undefined);
      }
    },
    [persistedSpaceId, updateSettings],
  );

  const handleRevealCollection = useCallback(
    (spaceId: string, collectionId: string) => {
      handleSelectSpace(spaceId);
      void expandCollection(collectionId).catch(() => undefined);
      navigationSeqRef.current += 1;
      setNavigationRequest({
        id: navigationSeqRef.current,
        kind: "reveal-collection",
        spaceId,
        collectionId,
      });
    },
    [expandCollection, handleSelectSpace],
  );

  const handleOpenSearchNote = useCallback(
    (spaceId: string, collectionId: string, note: SavedNoteItem) => {
      handleSelectSpace(spaceId);
      void expandCollection(collectionId).catch(() => undefined);
      navigationSeqRef.current += 1;
      setNavigationRequest({
        id: navigationSeqRef.current,
        kind: "open-note",
        spaceId,
        collectionId,
        note,
      });
    },
    [expandCollection, handleSelectSpace],
  );

  const handleNavigationHandled = useCallback((requestId: number) => {
    setNavigationRequest((current) => (current?.id === requestId ? null : current));
  }, []);

  if (workspaceState.loading || settingsState.loading) {
    return <div className="h-screen w-screen bg-background" aria-busy="true" />;
  }

  return (
    <>
      <WorkbenchLayout
        workspaceState={workspaceState}
        settingsState={settingsState}
        liveTabsState={liveTabsState}
        activeSpace={activeSpace}
        navigationRequest={navigationRequest}
        onNavigationHandled={handleNavigationHandled}
        onSelectSpace={handleSelectSpace}
        onOpenSearch={() => setActivePanel("search")}
        onOpenSync={() => setActivePanel("sync")}
        onOpenSettings={() => setActivePanel("settings")}
      />

      <SearchDialog
        open={activePanel === "search"}
        onOpenChange={(open) => {
          if (!open) {
            setActivePanel((current) => (current === "search" ? null : current));
          }
        }}
        workspace={workspaceState.workspace}
        activeSpaceId={activeSpace.id}
        openTabMode={settingsState.settings.openTabMode}
        removeOnAltClick={settingsState.settings.removeOnAltClick}
        onDeleteTab={workspaceState.deleteItem}
        onSelectSpace={handleSelectSpace}
        onRevealCollection={handleRevealCollection}
        onOpenNote={handleOpenSearchNote}
      />

      <SettingsDialog
        open={activePanel === "settings"}
        onOpenChange={(open) => {
          if (!open) {
            setActivePanel((current) => (current === "settings" ? null : current));
          }
        }}
        settings={settingsState.settings}
        onUpdateSettings={settingsState.updateSettings}
      />

      <SyncDialog
        open={activePanel === "sync"}
        onOpenChange={(open) => {
          if (!open) {
            setActivePanel((current) => (current === "sync" ? null : current));
          }
        }}
        syncSettings={settingsState.syncSettings}
        onUpdateSyncSettings={settingsState.updateSyncSettings}
        onImportWorkspace={workspaceState.importWorkspace}
      />
    </>
  );
}
