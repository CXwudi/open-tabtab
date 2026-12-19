import {
  DndContext,
  type DragEndEvent,
  type DragOverEvent,
  DragOverlay,
  type DragStartEvent,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { FolderPlus, GripVertical, Layers } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SessionSidebar, LiveTabSurface } from "@/components/layout/SessionSidebar";
import { SpacesSidebar } from "@/components/layout/SpacesSidebar";
import { Button } from "@/components/ui/button";
import { CollectionCard } from "@/components/workspace/CollectionCard";
import { NoteCardSurface } from "@/components/workspace/NoteCard";
import { NoteModal, type NoteModalMode } from "@/components/workspace/NoteModal";
import { SpaceHeader } from "@/components/workspace/SpaceHeader";
import { TabCardSurface } from "@/components/workspace/TabCard";
import type { UseLiveTabsResult } from "@/hooks/useLiveTabs";
import type { UseSettingsResult } from "@/hooks/useSettings";
import type { UseWorkspaceResult } from "@/hooks/useWorkspace";
import {
  SafePointerSensor,
  hasEventAltKey,
  parseDndId,
  resolveWorkbenchDrop,
  toCollectionDndId,
  workbenchCollisionDetection,
} from "@/lib/dnd";
import { cn } from "@/lib/utils";
import {
  CHROME_GROUP_COLOR_STYLES,
  type LiveTab,
  stashLiveTabToCollection,
} from "@/services/tab-groups";
import type { Collection, CollectionItem, SavedNoteItem, Space } from "@/types/schema";

export type WorkbenchNavigationRequest =
  | {
      id: number;
      kind: "reveal-collection";
      spaceId: string;
      collectionId: string;
    }
  | {
      id: number;
      kind: "open-note";
      spaceId: string;
      collectionId: string;
      note: SavedNoteItem;
    };

export interface WorkbenchLayoutProps {
  workspaceState: UseWorkspaceResult;
  settingsState: UseSettingsResult;
  liveTabsState: UseLiveTabsResult;
  activeSpace: Space;
  navigationRequest: WorkbenchNavigationRequest | null;
  onNavigationHandled: (requestId: number) => void;
  onSelectSpace: (spaceId: string) => void;
  onOpenSearch: () => void;
  onOpenSync: () => void;
  onOpenSettings: () => void;
}

type ActiveDragPreview =
  | { kind: "collection"; collection: Collection }
  | { kind: "item"; item: CollectionItem }
  | { kind: "live"; tab: LiveTab };

type ActiveNoteModalState =
  | {
      kind: "create";
      draftKey: string;
      spaceId: string;
      collectionId: string;
    }
  | {
      kind: "edit";
      spaceId: string;
      collectionId: string;
      note: SavedNoteItem;
      initialMode: NoteModalMode;
    };

/**
 * Full-viewport 3-pane TabTab workbench (`SpacesSidebar`, sticky `SpaceHeader`
 * + scrollable Collections, and live `SessionSidebar`).
 *
 * Drag-and-drop architecture:
 * - `SpacesSidebar` runs its own isolated `<DndContext>` for vertical Space
 *   reordering so Space drags never collide with workbench cards.
 * - The center pane and right `SessionSidebar` share a single `<DndContext>`
 *   using `SafePointerSensor` (`distance: 5`, `[data-no-dnd="true"]` exclusion)
 *   and `workbenchCollisionDetection` to handle Collection reordering, within-
 *   and cross-Collection Tab/Note moves, and live-tab stashing (tracking `Alt`
 *   key state throughout drags to honor the keep-open modifier).
 */
export function WorkbenchLayout({
  workspaceState,
  settingsState,
  liveTabsState,
  activeSpace,
  navigationRequest,
  onNavigationHandled,
  onSelectSpace,
  onOpenSearch,
  onOpenSync,
  onOpenSettings,
}: WorkbenchLayoutProps) {
  const { workspace } = workspaceState;
  const { settings, syncSettings } = settingsState;

  const [activeDrag, setActiveDrag] = useState<ActiveDragPreview | null>(null);
  const [overCollectionId, setOverCollectionId] = useState<string | null>(null);
  const [altDuringDrag, setAltDuringDrag] = useState(false);
  const [autoEditCollectionId, setAutoEditCollectionId] = useState<string | null>(null);
  const [highlightedCollectionId, setHighlightedCollectionId] = useState<string | null>(null);
  const [noteModal, setNoteModal] = useState<ActiveNoteModalState | null>(null);

  const altPressedRef = useRef(false);
  const highlightTimerRef = useRef<number | null>(null);

  const sensors = useSensors(
    useSensor(SafePointerSensor, {
      activationConstraint: { distance: 5 },
    }),
  );

  const collapsedSet = useMemo(
    () => new Set(settings.collapsedCollectionIds),
    [settings.collapsedCollectionIds],
  );

  const otherSpaces = useMemo(
    () => workspace.spaces.filter((space) => space.id !== activeSpace.id),
    [workspace.spaces, activeSpace.id],
  );

  const pinnedCollections = useMemo(
    () => activeSpace.collections.filter((col) => col.pinned),
    [activeSpace.collections],
  );

  const unpinnedCollections = useMemo(
    () => activeSpace.collections.filter((col) => !col.pinned),
    [activeSpace.collections],
  );

  const unpinnedCollectionDndIds = useMemo(
    () => unpinnedCollections.map((col) => toCollectionDndId(col.id)),
    [unpinnedCollections],
  );

  // Track Alt key state during an active drag so Alt+Drag keeps live browser tabs open.
  useEffect(() => {
    if (!activeDrag) {
      return undefined;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Alt") {
        altPressedRef.current = true;
        setAltDuringDrag(true);
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.key === "Alt") {
        altPressedRef.current = false;
        setAltDuringDrag(false);
      }
    };

    const handleBlur = () => {
      altPressedRef.current = false;
      setAltDuringDrag(false);
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", handleBlur);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", handleBlur);
    };
  }, [activeDrag]);

  // Global Cmd/Ctrl + J shortcut to open Search trigger (skipped while any modal dialog is open).
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) {
        return;
      }
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "j") {
        if (document.querySelector('[role="dialog"]')) {
          return;
        }
        event.preventDefault();
        onOpenSearch();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onOpenSearch]);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  // Fulfill cross-space Search Palette navigation once the target Space is active and rendered.
  useEffect(() => {
    if (!navigationRequest || navigationRequest.spaceId !== activeSpace.id) {
      return undefined;
    }

    const frame = requestAnimationFrame(() => {
      const targetElement = Array.from(
        document.querySelectorAll<HTMLElement>("[data-collection-id]"),
      ).find((element) => element.dataset.collectionId === navigationRequest.collectionId);
      if (targetElement && typeof targetElement.scrollIntoView === "function") {
        targetElement.scrollIntoView({ behavior: "smooth", block: "center" });
      }

      if (navigationRequest.kind === "reveal-collection") {
        setHighlightedCollectionId(navigationRequest.collectionId);
        if (highlightTimerRef.current !== null) {
          window.clearTimeout(highlightTimerRef.current);
        }
        highlightTimerRef.current = window.setTimeout(() => {
          setHighlightedCollectionId((current) =>
            current === navigationRequest.collectionId ? null : current,
          );
          highlightTimerRef.current = null;
        }, 1500);
      } else {
        setNoteModal({
          kind: "edit",
          spaceId: navigationRequest.spaceId,
          collectionId: navigationRequest.collectionId,
          note: navigationRequest.note,
          initialMode: "preview",
        });
      }

      onNavigationHandled(navigationRequest.id);
    });

    return () => cancelAnimationFrame(frame);
  }, [activeSpace.id, navigationRequest, onNavigationHandled]);

  const resolveHoveredCollectionId = useCallback(
    (overId: DragOverEvent["over"]): string | null => {
      const parsed = parseDndId(overId?.id);
      if (!parsed) {
        return null;
      }
      if (parsed.kind === "collection") {
        return parsed.collectionId;
      }
      if (parsed.kind === "item") {
        const owner = activeSpace.collections.find((col) =>
          col.items.some((item) => item.id === parsed.itemId),
        );
        return owner?.id ?? null;
      }
      return null;
    },
    [activeSpace.collections],
  );

  const handleDragStart = (event: DragStartEvent) => {
    const initialAlt = hasEventAltKey(event.activatorEvent);
    altPressedRef.current = initialAlt;
    setAltDuringDrag(initialAlt);

    const parsed = parseDndId(event.active.id);
    if (!parsed) {
      return;
    }

    if (parsed.kind === "collection") {
      const col = activeSpace.collections.find((entry) => entry.id === parsed.collectionId);
      if (col) {
        setActiveDrag({ kind: "collection", collection: col });
      }
      return;
    }

    if (parsed.kind === "item") {
      for (const col of activeSpace.collections) {
        const found = col.items.find((entry) => entry.id === parsed.itemId);
        if (found) {
          setActiveDrag({ kind: "item", item: found });
          return;
        }
      }
      return;
    }

    if (parsed.kind === "live") {
      const liveTab = liveTabsState.tabs.find((entry) => entry.tabId === parsed.tabId);
      if (liveTab) {
        setActiveDrag({ kind: "live", tab: liveTab });
      }
    }
  };

  const handleDragOver = (event: DragOverEvent) => {
    const activeParsed = parseDndId(event.active.id);
    if (activeParsed?.kind === "item" || activeParsed?.kind === "live") {
      setOverCollectionId(resolveHoveredCollectionId(event.over));
    } else {
      setOverCollectionId(null);
    }
  };

  const resetDragState = () => {
    setActiveDrag(null);
    setOverCollectionId(null);
    altPressedRef.current = false;
    setAltDuringDrag(false);
  };

  const handleDragCancel = () => {
    resetDragState();
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const keepOpen = altPressedRef.current;
    const resolution = resolveWorkbenchDrop(
      event.active.id,
      event.over?.id,
      activeSpace.collections,
    );

    resetDragState();

    if (!resolution) {
      return;
    }

    switch (resolution.type) {
      case "reorder-collection": {
        void workspaceState.reorderCollections(
          activeSpace.id,
          resolution.activeCollectionId,
          resolution.overCollectionId,
        );
        break;
      }
      case "reorder-item": {
        void workspaceState.reorderItemsInCollection(
          activeSpace.id,
          resolution.collectionId,
          resolution.activeItemId,
          resolution.overItemId,
        );
        break;
      }
      case "move-item": {
        void workspaceState.moveItemToCollection(
          activeSpace.id,
          resolution.fromCollectionId,
          resolution.itemId,
          activeSpace.id,
          resolution.toCollectionId,
          resolution.targetIndex,
        );
        break;
      }
      case "stash-live-tab": {
        const liveTab = liveTabsState.tabs.find((entry) => entry.tabId === resolution.tabId);
        if (!liveTab) {
          return;
        }
        void stashLiveTabToCollection({
          spaceId: activeSpace.id,
          collectionId: resolution.toCollectionId,
          tab: liveTab,
          targetIndex: resolution.targetIndex,
          closeTabs: settings.closeTabsOnSave,
          keepOpen,
        })
          .then((result) => {
            if (result) {
              return liveTabsState.refresh();
            }
            return undefined;
          })
          .catch(() => undefined);
        break;
      }
    }
  };

  const handleAddCollection = useCallback(() => {
    void workspaceState
      .addCollection(activeSpace.id, {
        name: "New Collection",
        prepend: true,
      })
      .then((created) => {
        if (created) {
          setAutoEditCollectionId(created.id);
        }
      })
      .catch(() => undefined);
  }, [activeSpace.id, workspaceState]);

  const handleAddNote = useCallback(
    (collectionId: string) => {
      // Defer creating the Note item until the user enters non-empty content so
      // pressing Escape on a blank new note leaves no orphan card or timestamp bump.
      setNoteModal({
        kind: "create",
        draftKey: `new:${collectionId}:${Date.now()}`,
        spaceId: activeSpace.id,
        collectionId,
      });
    },
    [activeSpace.id],
  );

  const handleOpenNote = useCallback(
    (collectionId: string, note: SavedNoteItem, initialMode: NoteModalMode) => {
      setNoteModal({
        kind: "edit",
        spaceId: activeSpace.id,
        collectionId,
        note,
        initialMode,
      });
    },
    [activeSpace.id],
  );

  const resolvedActiveNote = useMemo(() => {
    if (!noteModal || noteModal.kind !== "edit") {
      return null;
    }
    const targetSpace = workspace.spaces.find((s) => s.id === noteModal.spaceId);
    const targetCollection = targetSpace?.collections.find((c) => c.id === noteModal.collectionId);
    const liveItem = targetCollection?.items.find((item) => item.id === noteModal.note.id);
    return liveItem && liveItem.type === "note" ? liveItem : noteModal.note;
  }, [noteModal, workspace.spaces]);

  const handleSaveNote = useCallback(
    async (patch: { title: string; content: string }) => {
      if (!noteModal) {
        return;
      }
      if (noteModal.kind === "create") {
        await workspaceState.addNote(noteModal.spaceId, noteModal.collectionId, patch);
        return;
      }
      await workspaceState.updateNote(
        noteModal.spaceId,
        noteModal.collectionId,
        noteModal.note.id,
        patch,
      );
    },
    [noteModal, workspaceState],
  );

  const handleToggleCollapsed = useCallback(
    (collectionId: string) => {
      void settingsState.toggleCollectionCollapsed(collectionId);
    },
    [settingsState],
  );

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-background text-foreground">
      <SpacesSidebar
        spaces={workspace.spaces}
        activeSpaceId={activeSpace.id}
        collapsed={settings.isSidebarCollapsed}
        onToggleCollapsed={() =>
          void settingsState.updateSettings({
            isSidebarCollapsed: !settings.isSidebarCollapsed,
          })
        }
        onSelectSpace={onSelectSpace}
        onAddSpace={workspaceState.addSpace}
        onRenameSpace={workspaceState.renameSpace}
        onUpdateSpaceIcon={workspaceState.updateSpaceIcon}
        onDeleteSpace={workspaceState.deleteSpace}
        onReorderSpaces={workspaceState.reorderSpaces}
        syncIndicator={
          syncSettings.lastSyncError ? "error" : syncSettings.pendingSync ? "pending" : "idle"
        }
        onOpenSync={onOpenSync}
        onOpenSettings={onOpenSettings}
      />

      <DndContext
        sensors={sensors}
        collisionDetection={workbenchCollisionDetection}
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragEnd={handleDragEnd}
        onDragCancel={handleDragCancel}
      >
        <main className="flex min-w-0 flex-1 flex-col overflow-hidden bg-background">
          <SpaceHeader
            key={activeSpace.id}
            space={activeSpace}
            onRenameSpace={workspaceState.renameSpace}
            onAddCollection={handleAddCollection}
            onOpenSearch={onOpenSearch}
          />

          <div className="flex-1 overflow-y-auto px-6 py-5">
            {activeSpace.collections.length === 0 ? (
              <div className="mx-auto mt-16 flex max-w-md flex-col items-center rounded-2xl border border-dashed border-border/90 bg-muted/20 px-8 py-10 text-center">
                <div className="mb-3 flex size-11 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                  <Layers className="size-5" aria-hidden="true" />
                </div>
                <h2 className="text-base font-semibold text-foreground">No collections yet</h2>
                <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                  Create a collection to organize tabs and Markdown notes, or save an open tab group
                  from the right sidebar.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  className="mt-5"
                  onClick={handleAddCollection}
                >
                  <FolderPlus className="size-4" aria-hidden="true" />
                  Create first collection
                </Button>
              </div>
            ) : (
              <div
                className={
                  settings.cardDensity === "compact" ? "space-y-4 pb-8" : "space-y-6 pb-10"
                }
              >
                {pinnedCollections.map((collection) => (
                  <CollectionCard
                    key={collection.id}
                    collection={collection}
                    spaceId={activeSpace.id}
                    otherSpaces={otherSpaces}
                    collapsed={collapsedSet.has(collection.id)}
                    isDropTarget={overCollectionId === collection.id}
                    isHighlighted={highlightedCollectionId === collection.id}
                    autoEdit={autoEditCollectionId === collection.id}
                    density={settings.cardDensity}
                    openTabMode={settings.openTabMode}
                    openCollectionAsGroup={settings.openCollectionAsGroup}
                    removeOnAltClick={settings.removeOnAltClick}
                    onAutoEditHandled={() => setAutoEditCollectionId(null)}
                    onToggleCollapsed={handleToggleCollapsed}
                    onUpdateCollection={(collectionId, patch) =>
                      workspaceState.updateCollection(activeSpace.id, collectionId, patch)
                    }
                    onDeleteCollection={(collectionId) =>
                      workspaceState.deleteCollection(activeSpace.id, collectionId)
                    }
                    onRemoveCollectionTabs={(collectionId, itemIds) =>
                      workspaceState.removeCollectionTabs(activeSpace.id, collectionId, itemIds)
                    }
                    onMoveCollectionToSpace={(collectionId, toSpaceId) =>
                      workspaceState.moveCollectionToSpace(activeSpace.id, collectionId, toSpaceId)
                    }
                    onAddNote={handleAddNote}
                    onOpenNote={handleOpenNote}
                    onUpdateTab={(collectionId, itemId, patch) =>
                      workspaceState.updateTab(activeSpace.id, collectionId, itemId, patch)
                    }
                    onDeleteItem={(collectionId, itemId) =>
                      workspaceState.deleteItem(activeSpace.id, collectionId, itemId)
                    }
                  />
                ))}

                <SortableContext
                  items={unpinnedCollectionDndIds}
                  strategy={verticalListSortingStrategy}
                >
                  {unpinnedCollections.map((collection) => (
                    <CollectionCard
                      key={collection.id}
                      collection={collection}
                      spaceId={activeSpace.id}
                      otherSpaces={otherSpaces}
                      collapsed={collapsedSet.has(collection.id)}
                      isDropTarget={overCollectionId === collection.id}
                      isHighlighted={highlightedCollectionId === collection.id}
                      autoEdit={autoEditCollectionId === collection.id}
                      density={settings.cardDensity}
                      openTabMode={settings.openTabMode}
                      openCollectionAsGroup={settings.openCollectionAsGroup}
                      removeOnAltClick={settings.removeOnAltClick}
                      onAutoEditHandled={() => setAutoEditCollectionId(null)}
                      onToggleCollapsed={handleToggleCollapsed}
                      onUpdateCollection={(collectionId, patch) =>
                        workspaceState.updateCollection(activeSpace.id, collectionId, patch)
                      }
                      onDeleteCollection={(collectionId) =>
                        workspaceState.deleteCollection(activeSpace.id, collectionId)
                      }
                      onRemoveCollectionTabs={(collectionId, itemIds) =>
                        workspaceState.removeCollectionTabs(activeSpace.id, collectionId, itemIds)
                      }
                      onMoveCollectionToSpace={(collectionId, toSpaceId) =>
                        workspaceState.moveCollectionToSpace(
                          activeSpace.id,
                          collectionId,
                          toSpaceId,
                        )
                      }
                      onAddNote={handleAddNote}
                      onOpenNote={handleOpenNote}
                      onUpdateTab={(collectionId, itemId, patch) =>
                        workspaceState.updateTab(activeSpace.id, collectionId, itemId, patch)
                      }
                      onDeleteItem={(collectionId, itemId) =>
                        workspaceState.deleteItem(activeSpace.id, collectionId, itemId)
                      }
                    />
                  ))}
                </SortableContext>
              </div>
            )}
          </div>
        </main>

        <SessionSidebar
          activeSpaceId={activeSpace.id}
          tabs={liveTabsState.tabs}
          groupsById={liveTabsState.groupsById}
          collapsed={settings.isSessionBarCollapsed}
          sortOrder={settings.sessionTabSort}
          closeTabsOnSave={settings.closeTabsOnSave}
          onToggleCollapsed={() =>
            void settingsState.updateSettings({
              isSessionBarCollapsed: !settings.isSessionBarCollapsed,
            })
          }
          onToggleSortOrder={() =>
            void settingsState.updateSettings({
              sessionTabSort: settings.sessionTabSort === "asc" ? "desc" : "asc",
            })
          }
          onFocusTab={liveTabsState.focusTab}
          onCloseTabs={liveTabsState.closeTabs}
          onToggleGroupCollapsed={liveTabsState.toggleGroupCollapsed}
          onUpdateGroupColor={liveTabsState.updateGroupColor}
          onDropGroup={liveTabsState.dropGroup}
          onRefreshLiveTabs={liveTabsState.refresh}
        />

        <DragOverlay dropAnimation={null}>
          {activeDrag?.kind === "collection" ? (
            <div className="inline-flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm font-semibold text-foreground shadow-lg">
              <GripVertical className="size-4 text-muted-foreground" aria-hidden="true" />
              {activeDrag.collection.color ? (
                <span
                  className={cn(
                    "size-2.5 rounded-full",
                    CHROME_GROUP_COLOR_STYLES[activeDrag.collection.color].dotClass,
                  )}
                  aria-hidden="true"
                />
              ) : null}
              <span className="max-w-56 truncate">{activeDrag.collection.name}</span>
              <span className="text-xs font-normal text-muted-foreground">
                ({activeDrag.collection.items.length})
              </span>
            </div>
          ) : activeDrag?.kind === "item" ? (
            activeDrag.item.type === "tab" ? (
              <TabCardSurface
                item={activeDrag.item}
                density={settings.cardDensity}
                className="w-56"
              />
            ) : (
              <NoteCardSurface
                item={activeDrag.item}
                density={settings.cardDensity}
                className="w-56"
              />
            )
          ) : activeDrag?.kind === "live" ? (
            <LiveTabSurface
              tab={activeDrag.tab}
              keepOpenHint={altDuringDrag && settings.closeTabsOnSave && !activeDrag.tab.pinned}
            />
          ) : null}
        </DragOverlay>
      </DndContext>

      <NoteModal
        note={resolvedActiveNote}
        open={noteModal !== null}
        isCreating={noteModal?.kind === "create"}
        sessionKey={
          noteModal?.kind === "create"
            ? noteModal.draftKey
            : noteModal
              ? `${noteModal.note.id}:${noteModal.initialMode}`
              : "closed"
        }
        initialMode={noteModal?.kind === "edit" ? noteModal.initialMode : "write"}
        onSave={handleSaveNote}
        onClose={() => setNoteModal(null)}
      />
    </div>
  );
}
