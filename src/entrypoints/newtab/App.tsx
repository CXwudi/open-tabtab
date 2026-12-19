import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { WorkbenchLayout } from "@/components/layout/WorkbenchLayout";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useLiveTabs } from "@/hooks/useLiveTabs";
import { useSettings } from "@/hooks/useSettings";
import { useWorkspace } from "@/hooks/useWorkspace";
import type { Space, ThemeMode } from "@/types/schema";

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
 * user settings, live browser tabs/groups, theme synchronization, and active
 * Space resolution.
 */
export default function App() {
  const workspaceState = useWorkspace();
  const settingsState = useSettings();
  const liveTabsState = useLiveTabs({
    showPinnedTabs: settingsState.settings.showPinnedTabs,
  });

  const [selectedSpaceId, setSelectedSpaceId] = useState<string | null>(null);
  const [activePanel, setActivePanel] = useState<ActivePanel>(null);
  const creatingFallbackSpaceRef = useRef(false);
  const healingSpaceIdRef = useRef<string | null>(null);

  const { addSpace } = workspaceState;
  const { updateSettings } = settingsState;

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

  const panelMeta: Record<Exclude<ActivePanel, null>, { title: string; description: string }> = {
    search: {
      title: "Search Tabs & Notes",
      description:
        "Quick search palette across saved tabs, URLs, Markdown notes, collections, and spaces.",
    },
    settings: {
      title: "Settings",
      description:
        "Workspace preferences including theme, card density, tab opening mode, and stash options.",
    },
    sync: {
      title: "Sync & Backup",
      description: "JSON workspace export/import and GitHub Gist synchronization.",
    },
  };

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
        onSelectSpace={handleSelectSpace}
        onOpenSearch={() => setActivePanel("search")}
        onOpenSync={() => setActivePanel("sync")}
        onOpenSettings={() => setActivePanel("settings")}
      />

      <Dialog
        open={activePanel !== null}
        onOpenChange={(open) => {
          if (!open) {
            setActivePanel(null);
          }
        }}
      >
        <DialogContent className="max-w-sm">
          {activePanel ? (
            <>
              <DialogHeader>
                <DialogTitle>{panelMeta[activePanel].title}</DialogTitle>
                <DialogDescription>{panelMeta[activePanel].description}</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setActivePanel(null)}>
                  Close
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
