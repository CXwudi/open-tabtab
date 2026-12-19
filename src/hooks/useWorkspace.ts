import { useCallback, useEffect, useRef, useState } from "react";
import { createId, sanitizeFavIconUrl } from "@/lib/utils";
import { autoSyncWithGist } from "@/services/gist-sync";
import { type ImportMode, importWorkspaceJson } from "@/services/json-transfer";
import {
  getSyncSettings,
  getWorkspace,
  mutateWorkspace,
  subscribeSyncSettings,
  subscribeWorkspace,
} from "@/services/storage";
import {
  type ChromeGroupColor,
  type Collection,
  type CollectionItem,
  DEFAULT_SYNC_SETTINGS,
  type OpenTabTabExportV1,
  type SavedNoteItem,
  type SavedTabItem,
  type Space,
  type SyncSettings,
  createDefaultWorkspace,
  sanitizeTabItemFavicon,
} from "@/types/schema";

export const AUTO_SYNC_DEBOUNCE_MS = 5000;

export interface AddCollectionInput {
  name: string;
  color?: ChromeGroupColor;
  pinned?: boolean;
  items?: CollectionItem[];
  prepend?: boolean;
}

export interface UpdateCollectionPatch {
  name?: string;
  color?: ChromeGroupColor | null;
  pinned?: boolean;
}

export interface AddTabInput {
  title: string;
  url: string;
  favIconUrl?: string;
}

export interface UpdateTabPatch {
  title?: string;
  url?: string;
  favIconUrl?: string | null;
}

export interface AddNoteInput {
  title?: string;
  content?: string;
}

export interface UpdateNotePatch {
  title?: string;
  content?: string;
}

export interface UseWorkspaceResult {
  workspace: OpenTabTabExportV1;
  loading: boolean;
  addSpace: (name: string, icon?: string) => Promise<Space>;
  renameSpace: (spaceId: string, name: string) => Promise<void>;
  updateSpaceIcon: (spaceId: string, icon: string) => Promise<void>;
  deleteSpace: (spaceId: string) => Promise<void>;
  reorderSpaces: (activeSpaceId: string, overSpaceId: string) => Promise<void>;
  addCollection: (spaceId: string, input: AddCollectionInput) => Promise<Collection | null>;
  updateCollection: (
    spaceId: string,
    collectionId: string,
    patch: UpdateCollectionPatch,
  ) => Promise<void>;
  deleteCollection: (spaceId: string, collectionId: string) => Promise<void>;
  removeCollectionTabs: (
    spaceId: string,
    collectionId: string,
    itemIds?: readonly string[],
  ) => Promise<void>;
  reorderCollections: (
    spaceId: string,
    activeCollectionId: string,
    overCollectionId: string,
  ) => Promise<void>;
  moveCollectionToSpace: (
    fromSpaceId: string,
    collectionId: string,
    toSpaceId: string,
    targetIndex?: number,
  ) => Promise<void>;
  addTab: (
    spaceId: string,
    collectionId: string,
    input: AddTabInput,
    targetIndex?: number,
  ) => Promise<SavedTabItem | null>;
  addTabsToCollection: (
    spaceId: string,
    collectionId: string,
    tabs: readonly AddTabInput[],
    targetIndex?: number,
  ) => Promise<SavedTabItem[]>;
  updateTab: (
    spaceId: string,
    collectionId: string,
    itemId: string,
    patch: UpdateTabPatch,
  ) => Promise<void>;
  addNote: (
    spaceId: string,
    collectionId: string,
    input?: AddNoteInput,
    targetIndex?: number,
  ) => Promise<SavedNoteItem | null>;
  updateNote: (
    spaceId: string,
    collectionId: string,
    itemId: string,
    patch: UpdateNotePatch,
  ) => Promise<void>;
  deleteItem: (spaceId: string, collectionId: string, itemId: string) => Promise<void>;
  reorderItemsInCollection: (
    spaceId: string,
    collectionId: string,
    activeItemId: string,
    overItemId: string,
  ) => Promise<void>;
  moveItemToCollection: (
    fromSpaceId: string,
    fromCollectionId: string,
    itemId: string,
    toSpaceId: string,
    toCollectionId: string,
    targetIndex?: number,
  ) => Promise<void>;
  importWorkspace: (rawJson: string, mode: ImportMode) => Promise<OpenTabTabExportV1>;
}

export function moveArrayItem<T>(items: readonly T[], fromIndex: number, toIndex: number): T[] {
  if (
    fromIndex < 0 ||
    fromIndex >= items.length ||
    toIndex < 0 ||
    toIndex >= items.length ||
    fromIndex === toIndex
  ) {
    return [...items];
  }

  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);
  if (moved === undefined) {
    return [...items];
  }
  next.splice(toIndex, 0, moved);
  return next;
}

function clampInsertIndex(length: number, targetIndex?: number): number {
  if (targetIndex === undefined) {
    return length;
  }
  return Math.max(0, Math.min(length, targetIndex));
}

function insertAt<T>(items: readonly T[], inserted: readonly T[], targetIndex?: number): T[] {
  const index = clampInsertIndex(items.length, targetIndex);
  return [...items.slice(0, index), ...inserted, ...items.slice(index)];
}

function isAutoSyncReady(sync: SyncSettings): boolean {
  return sync.autoSync && sync.githubToken.trim().length > 0;
}

function buildSavedTabItem(input: AddTabInput, createdAt: number): SavedTabItem {
  const favIconUrl = sanitizeFavIconUrl(input.favIconUrl);
  const base: SavedTabItem = {
    id: createId(),
    type: "tab",
    title: input.title,
    url: input.url.trim(),
    createdAt,
  };
  return favIconUrl ? { ...base, favIconUrl } : base;
}

/**
 * React hook for the ordered Open TabTab workspace (`spaces`, `collections`, tabs, and notes).
 * Handles serialized mutations, cross-tab reactivity, startup/activation Gist auto-sync,
 * and 5-second debounced auto-sync after local edits with timer cleanup on unmount.
 */
export function useWorkspace(): UseWorkspaceResult {
  const [workspace, setWorkspace] = useState<OpenTabTabExportV1>(() => createDefaultWorkspace());
  const [loading, setLoading] = useState(true);

  const syncSettingsRef = useRef<SyncSettings>({ ...DEFAULT_SYNC_SETTINGS });
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasTriggeredStartupSyncRef = useRef(false);
  const lastObservedUpdatedAtRef = useRef<number>(0);

  const clearDebouncedAutoSync = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }, []);

  const scheduleDebouncedAutoSync = useCallback(() => {
    clearDebouncedAutoSync();
    if (!isAutoSyncReady(syncSettingsRef.current)) {
      return;
    }

    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      if (isAutoSyncReady(syncSettingsRef.current)) {
        void autoSyncWithGist().catch(() => undefined);
      }
    }, AUTO_SYNC_DEBOUNCE_MS);
  }, [clearDebouncedAutoSync]);

  useEffect(() => {
    let cancelled = false;
    let receivedWorkspaceUpdate = false;
    let receivedSyncUpdate = false;

    // Subscribe to sync settings before workspace changes so atomic workspace+pendingSync writes
    // (such as live-tab stashing) update syncSettingsRef before subscribeWorkspace runs.
    const unsubscribeSync = subscribeSyncSettings((nextSync) => {
      if (cancelled) {
        return;
      }
      const wasReady = isAutoSyncReady(syncSettingsRef.current);
      receivedSyncUpdate = true;
      syncSettingsRef.current = nextSync;
      if (!isAutoSyncReady(nextSync)) {
        clearDebouncedAutoSync();
      } else if (!wasReady) {
        hasTriggeredStartupSyncRef.current = true;
        void autoSyncWithGist().catch(() => undefined);
      }
    });

    const unsubscribeWorkspace = subscribeWorkspace((nextWorkspace) => {
      if (cancelled) {
        return;
      }
      const didAdvance = nextWorkspace.updatedAt > lastObservedUpdatedAtRef.current;
      lastObservedUpdatedAtRef.current = nextWorkspace.updatedAt;
      receivedWorkspaceUpdate = true;
      setWorkspace(nextWorkspace);

      if (
        didAdvance &&
        syncSettingsRef.current.pendingSync &&
        isAutoSyncReady(syncSettingsRef.current)
      ) {
        scheduleDebouncedAutoSync();
      }
    });

    void Promise.all([getWorkspace(), getSyncSettings()])
      .then(([loadedWorkspace, loadedSync]) => {
        if (cancelled) {
          return;
        }
        if (!receivedWorkspaceUpdate) {
          lastObservedUpdatedAtRef.current = loadedWorkspace.updatedAt;
          setWorkspace(loadedWorkspace);
        }
        const effectiveSync = receivedSyncUpdate ? syncSettingsRef.current : loadedSync;
        if (!receivedSyncUpdate) {
          syncSettingsRef.current = loadedSync;
        }
        setLoading(false);

        if (!hasTriggeredStartupSyncRef.current && isAutoSyncReady(effectiveSync)) {
          hasTriggeredStartupSyncRef.current = true;
          void autoSyncWithGist().catch(() => undefined);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
      clearDebouncedAutoSync();
      unsubscribeWorkspace();
      unsubscribeSync();
    };
  }, [clearDebouncedAutoSync, scheduleDebouncedAutoSync]);

  const runMutation = useCallback(
    async (
      updater: (current: OpenTabTabExportV1) => OpenTabTabExportV1,
    ): Promise<OpenTabTabExportV1> => {
      let didMutate = false;
      const persisted = await mutateWorkspace((current) => {
        const next = updater(current);
        didMutate = next !== current;
        return next;
      });

      lastObservedUpdatedAtRef.current = persisted.updatedAt;
      setWorkspace(persisted);
      if (didMutate) {
        scheduleDebouncedAutoSync();
      }
      return persisted;
    },
    [scheduleDebouncedAutoSync],
  );

  const addSpace = useCallback(
    async (name: string, icon = "compass"): Promise<Space> => {
      const now = Date.now();
      const created: Space = {
        id: createId(),
        name: name.trim() || "Untitled Space",
        icon: icon.trim() || "compass",
        createdAt: now,
        updatedAt: now,
        collections: [],
      };

      await runMutation((current) => ({
        ...current,
        spaces: [...current.spaces, created],
      }));

      return created;
    },
    [runMutation],
  );

  const renameSpace = useCallback(
    async (spaceId: string, name: string): Promise<void> => {
      const trimmed = name.trim();
      if (!trimmed) {
        return;
      }
      const now = Date.now();

      await runMutation((current) => {
        const targetIndex = current.spaces.findIndex((space) => space.id === spaceId);
        if (targetIndex === -1) {
          return current;
        }
        const existing = current.spaces[targetIndex];
        if (!existing || existing.name === trimmed) {
          return current;
        }

        return {
          ...current,
          spaces: current.spaces.map((space) =>
            space.id === spaceId ? { ...space, name: trimmed, updatedAt: now } : space,
          ),
        };
      });
    },
    [runMutation],
  );

  const updateSpaceIcon = useCallback(
    async (spaceId: string, icon: string): Promise<void> => {
      const trimmed = icon.trim();
      if (!trimmed) {
        return;
      }
      const now = Date.now();

      await runMutation((current) => {
        const existing = current.spaces.find((space) => space.id === spaceId);
        if (!existing || existing.icon === trimmed) {
          return current;
        }

        return {
          ...current,
          spaces: current.spaces.map((space) =>
            space.id === spaceId ? { ...space, icon: trimmed, updatedAt: now } : space,
          ),
        };
      });
    },
    [runMutation],
  );

  const deleteSpace = useCallback(
    async (spaceId: string): Promise<void> => {
      await runMutation((current) => {
        const exists = current.spaces.some((space) => space.id === spaceId);
        if (!exists) {
          return current;
        }
        return {
          ...current,
          spaces: current.spaces.filter((space) => space.id !== spaceId),
        };
      });
    },
    [runMutation],
  );

  const reorderSpaces = useCallback(
    async (activeSpaceId: string, overSpaceId: string): Promise<void> => {
      if (activeSpaceId === overSpaceId) {
        return;
      }

      await runMutation((current) => {
        const fromIndex = current.spaces.findIndex((space) => space.id === activeSpaceId);
        const toIndex = current.spaces.findIndex((space) => space.id === overSpaceId);
        if (fromIndex === -1 || toIndex === -1 || fromIndex === toIndex) {
          return current;
        }

        return {
          ...current,
          spaces: moveArrayItem(current.spaces, fromIndex, toIndex),
        };
      });
    },
    [runMutation],
  );

  const addCollection = useCallback(
    async (spaceId: string, input: AddCollectionInput): Promise<Collection | null> => {
      const now = Date.now();
      const baseCollection: Collection = {
        id: createId(),
        name: input.name.trim() || "Untitled Collection",
        pinned: input.pinned ?? false,
        createdAt: now,
        updatedAt: now,
        items: (input.items ?? []).map((item) =>
          item.type === "tab" ? sanitizeTabItemFavicon(item) : { ...item },
        ),
      };
      const created: Collection = input.color
        ? { ...baseCollection, color: input.color }
        : baseCollection;

      let wasAdded = false;
      await runMutation((current) => {
        if (!current.spaces.some((space) => space.id === spaceId)) {
          return current;
        }
        wasAdded = true;
        return {
          ...current,
          spaces: current.spaces.map((space) => {
            if (space.id !== spaceId) {
              return space;
            }
            return {
              ...space,
              updatedAt: now,
              collections: input.prepend
                ? [created, ...space.collections]
                : [...space.collections, created],
            };
          }),
        };
      });

      return wasAdded ? created : null;
    },
    [runMutation],
  );

  const updateCollection = useCallback(
    async (spaceId: string, collectionId: string, patch: UpdateCollectionPatch): Promise<void> => {
      const now = Date.now();

      await runMutation((current) => {
        const space = current.spaces.find((entry) => entry.id === spaceId);
        const targetCollection = space?.collections.find((col) => col.id === collectionId);
        if (!targetCollection) {
          return current;
        }

        const nextName =
          patch.name !== undefined
            ? patch.name.trim() || targetCollection.name
            : targetCollection.name;
        const nextPinned = patch.pinned ?? targetCollection.pinned;
        const nextColor =
          patch.color === null
            ? undefined
            : patch.color !== undefined
              ? patch.color
              : targetCollection.color;

        if (
          nextName === targetCollection.name &&
          nextPinned === targetCollection.pinned &&
          nextColor === targetCollection.color
        ) {
          return current;
        }

        return {
          ...current,
          spaces: current.spaces.map((entry) => {
            if (entry.id !== spaceId) {
              return entry;
            }

            return {
              ...entry,
              updatedAt: now,
              collections: entry.collections.map((collection) => {
                if (collection.id !== collectionId) {
                  return collection;
                }

                if (nextColor === undefined) {
                  const { color: _removed, ...rest } = collection;
                  return {
                    ...rest,
                    name: nextName,
                    pinned: nextPinned,
                    updatedAt: now,
                  };
                }

                return {
                  ...collection,
                  name: nextName,
                  color: nextColor,
                  pinned: nextPinned,
                  updatedAt: now,
                };
              }),
            };
          }),
        };
      });
    },
    [runMutation],
  );

  const deleteCollection = useCallback(
    async (spaceId: string, collectionId: string): Promise<void> => {
      const now = Date.now();

      await runMutation((current) => {
        const space = current.spaces.find((entry) => entry.id === spaceId);
        if (!space?.collections.some((col) => col.id === collectionId)) {
          return current;
        }

        return {
          ...current,
          spaces: current.spaces.map((entry) =>
            entry.id === spaceId
              ? {
                  ...entry,
                  updatedAt: now,
                  collections: entry.collections.filter((col) => col.id !== collectionId),
                }
              : entry,
          ),
        };
      });
    },
    [runMutation],
  );

  /**
   * Removes opened `type: "tab"` items from a collection (used by Alt+Click open-and-remove).
   * When `itemIds` is provided, removes only those specific opened tab IDs so failed or
   * concurrently added tabs are preserved. Deletes the collection only if no items remain.
   */
  const removeCollectionTabs = useCallback(
    async (spaceId: string, collectionId: string, itemIds?: readonly string[]): Promise<void> => {
      const now = Date.now();
      const targetIdSet = itemIds ? new Set(itemIds) : null;
      const shouldRemove = (item: CollectionItem) =>
        item.type === "tab" && (targetIdSet === null || targetIdSet.has(item.id));

      await runMutation((current) => {
        const space = current.spaces.find((entry) => entry.id === spaceId);
        const target = space?.collections.find((col) => col.id === collectionId);
        if (!target || !target.items.some(shouldRemove)) {
          return current;
        }

        const remainingItems = target.items.filter((item) => !shouldRemove(item));

        return {
          ...current,
          spaces: current.spaces.map((entry) => {
            if (entry.id !== spaceId) {
              return entry;
            }
            if (remainingItems.length === 0) {
              return {
                ...entry,
                updatedAt: now,
                collections: entry.collections.filter((col) => col.id !== collectionId),
              };
            }
            return {
              ...entry,
              updatedAt: now,
              collections: entry.collections.map((col) =>
                col.id === collectionId
                  ? {
                      ...col,
                      updatedAt: now,
                      items: remainingItems,
                    }
                  : col,
              ),
            };
          }),
        };
      });
    },
    [runMutation],
  );

  const reorderCollections = useCallback(
    async (
      spaceId: string,
      activeCollectionId: string,
      overCollectionId: string,
    ): Promise<void> => {
      if (activeCollectionId === overCollectionId) {
        return;
      }
      const now = Date.now();

      await runMutation((current) => {
        const space = current.spaces.find((entry) => entry.id === spaceId);
        if (!space) {
          return current;
        }

        const fromIndex = space.collections.findIndex((col) => col.id === activeCollectionId);
        const toIndex = space.collections.findIndex((col) => col.id === overCollectionId);
        if (fromIndex === -1 || toIndex === -1 || fromIndex === toIndex) {
          return current;
        }

        return {
          ...current,
          spaces: current.spaces.map((entry) =>
            entry.id === spaceId
              ? {
                  ...entry,
                  updatedAt: now,
                  collections: moveArrayItem(entry.collections, fromIndex, toIndex),
                }
              : entry,
          ),
        };
      });
    },
    [runMutation],
  );

  const moveCollectionToSpace = useCallback(
    async (
      fromSpaceId: string,
      collectionId: string,
      toSpaceId: string,
      targetIndex?: number,
    ): Promise<void> => {
      const now = Date.now();

      await runMutation((current) => {
        const sourceSpace = current.spaces.find((space) => space.id === fromSpaceId);
        const targetSpace = current.spaces.find((space) => space.id === toSpaceId);
        if (!sourceSpace || !targetSpace) {
          return current;
        }

        const collectionIndex = sourceSpace.collections.findIndex((col) => col.id === collectionId);
        if (collectionIndex === -1) {
          return current;
        }

        const movingCollection = sourceSpace.collections[collectionIndex];
        if (!movingCollection) {
          return current;
        }

        if (fromSpaceId === toSpaceId) {
          if (targetIndex === undefined) {
            return current;
          }
          const clampedTarget = Math.max(
            0,
            Math.min(sourceSpace.collections.length - 1, targetIndex),
          );
          if (clampedTarget === collectionIndex) {
            return current;
          }
          return {
            ...current,
            spaces: current.spaces.map((space) =>
              space.id === fromSpaceId
                ? {
                    ...space,
                    updatedAt: now,
                    collections: moveArrayItem(space.collections, collectionIndex, clampedTarget),
                  }
                : space,
            ),
          };
        }

        const updatedCollection: Collection = { ...movingCollection, updatedAt: now };

        return {
          ...current,
          spaces: current.spaces.map((space) => {
            if (space.id === fromSpaceId) {
              return {
                ...space,
                updatedAt: now,
                collections: space.collections.filter((col) => col.id !== collectionId),
              };
            }
            if (space.id === toSpaceId) {
              return {
                ...space,
                updatedAt: now,
                collections: insertAt(space.collections, [updatedCollection], targetIndex),
              };
            }
            return space;
          }),
        };
      });
    },
    [runMutation],
  );

  const addTabsToCollection = useCallback(
    async (
      spaceId: string,
      collectionId: string,
      tabs: readonly AddTabInput[],
      targetIndex?: number,
    ): Promise<SavedTabItem[]> => {
      if (tabs.length === 0) {
        return [];
      }

      const now = Date.now();
      const createdItems = tabs.map((tab) => buildSavedTabItem(tab, now));

      let wasAdded = false;
      await runMutation((current) => {
        const space = current.spaces.find((entry) => entry.id === spaceId);
        if (!space?.collections.some((col) => col.id === collectionId)) {
          return current;
        }

        wasAdded = true;
        return {
          ...current,
          spaces: current.spaces.map((entry) => {
            if (entry.id !== spaceId) {
              return entry;
            }
            return {
              ...entry,
              updatedAt: now,
              collections: entry.collections.map((col) =>
                col.id === collectionId
                  ? {
                      ...col,
                      updatedAt: now,
                      items: insertAt(col.items, createdItems, targetIndex),
                    }
                  : col,
              ),
            };
          }),
        };
      });

      return wasAdded ? createdItems : [];
    },
    [runMutation],
  );

  const addTab = useCallback(
    async (
      spaceId: string,
      collectionId: string,
      input: AddTabInput,
      targetIndex?: number,
    ): Promise<SavedTabItem | null> => {
      const [created] = await addTabsToCollection(spaceId, collectionId, [input], targetIndex);
      return created ?? null;
    },
    [addTabsToCollection],
  );

  const updateTab = useCallback(
    async (
      spaceId: string,
      collectionId: string,
      itemId: string,
      patch: UpdateTabPatch,
    ): Promise<void> => {
      const now = Date.now();

      await runMutation((current) => {
        const space = current.spaces.find((entry) => entry.id === spaceId);
        const collection = space?.collections.find((col) => col.id === collectionId);
        const existing = collection?.items.find((item) => item.id === itemId);
        if (!existing || existing.type !== "tab") {
          return current;
        }

        const updatedBase: SavedTabItem = {
          ...existing,
          title: patch.title !== undefined ? patch.title : existing.title,
          url: patch.url !== undefined ? patch.url.trim() : existing.url,
        };

        let nextTab: SavedTabItem;
        if (patch.favIconUrl === null) {
          const { favIconUrl: _removed, ...withoutFavicon } = updatedBase;
          nextTab = withoutFavicon;
        } else if (patch.favIconUrl !== undefined) {
          nextTab = sanitizeTabItemFavicon({
            ...updatedBase,
            favIconUrl: patch.favIconUrl,
          });
        } else {
          nextTab = sanitizeTabItemFavicon(updatedBase);
        }

        if (
          nextTab.title === existing.title &&
          nextTab.url === existing.url &&
          nextTab.favIconUrl === existing.favIconUrl
        ) {
          return current;
        }

        return {
          ...current,
          spaces: current.spaces.map((entry) => {
            if (entry.id !== spaceId) {
              return entry;
            }
            return {
              ...entry,
              updatedAt: now,
              collections: entry.collections.map((col) => {
                if (col.id !== collectionId) {
                  return col;
                }
                return {
                  ...col,
                  updatedAt: now,
                  items: col.items.map((item) =>
                    item.id === itemId && item.type === "tab" ? nextTab : item,
                  ),
                };
              }),
            };
          }),
        };
      });
    },
    [runMutation],
  );

  const addNote = useCallback(
    async (
      spaceId: string,
      collectionId: string,
      input: AddNoteInput = {},
      targetIndex?: number,
    ): Promise<SavedNoteItem | null> => {
      const now = Date.now();
      const created: SavedNoteItem = {
        id: createId(),
        type: "note",
        title: input.title ?? "",
        content: input.content ?? "",
        createdAt: now,
        updatedAt: now,
      };

      let wasAdded = false;
      await runMutation((current) => {
        const space = current.spaces.find((entry) => entry.id === spaceId);
        if (!space?.collections.some((col) => col.id === collectionId)) {
          return current;
        }

        wasAdded = true;
        return {
          ...current,
          spaces: current.spaces.map((entry) => {
            if (entry.id !== spaceId) {
              return entry;
            }
            return {
              ...entry,
              updatedAt: now,
              collections: entry.collections.map((col) =>
                col.id === collectionId
                  ? {
                      ...col,
                      updatedAt: now,
                      items: insertAt(col.items, [created], targetIndex),
                    }
                  : col,
              ),
            };
          }),
        };
      });

      return wasAdded ? created : null;
    },
    [runMutation],
  );

  const updateNote = useCallback(
    async (
      spaceId: string,
      collectionId: string,
      itemId: string,
      patch: UpdateNotePatch,
    ): Promise<void> => {
      const now = Date.now();

      await runMutation((current) => {
        const space = current.spaces.find((entry) => entry.id === spaceId);
        const collection = space?.collections.find((col) => col.id === collectionId);
        const existing = collection?.items.find((item) => item.id === itemId);
        if (!existing || existing.type !== "note") {
          return current;
        }

        const nextTitle = patch.title !== undefined ? patch.title : existing.title;
        const nextContent = patch.content !== undefined ? patch.content : existing.content;
        if (nextTitle === existing.title && nextContent === existing.content) {
          return current;
        }

        return {
          ...current,
          spaces: current.spaces.map((entry) => {
            if (entry.id !== spaceId) {
              return entry;
            }
            return {
              ...entry,
              updatedAt: now,
              collections: entry.collections.map((col) => {
                if (col.id !== collectionId) {
                  return col;
                }
                return {
                  ...col,
                  updatedAt: now,
                  items: col.items.map((item) =>
                    item.id === itemId && item.type === "note"
                      ? {
                          ...item,
                          title: nextTitle,
                          content: nextContent,
                          updatedAt: now,
                        }
                      : item,
                  ),
                };
              }),
            };
          }),
        };
      });
    },
    [runMutation],
  );

  const deleteItem = useCallback(
    async (spaceId: string, collectionId: string, itemId: string): Promise<void> => {
      const now = Date.now();

      await runMutation((current) => {
        const space = current.spaces.find((entry) => entry.id === spaceId);
        const collection = space?.collections.find((col) => col.id === collectionId);
        if (!collection?.items.some((item) => item.id === itemId)) {
          return current;
        }

        return {
          ...current,
          spaces: current.spaces.map((entry) => {
            if (entry.id !== spaceId) {
              return entry;
            }
            return {
              ...entry,
              updatedAt: now,
              collections: entry.collections.map((col) =>
                col.id === collectionId
                  ? {
                      ...col,
                      updatedAt: now,
                      items: col.items.filter((item) => item.id !== itemId),
                    }
                  : col,
              ),
            };
          }),
        };
      });
    },
    [runMutation],
  );

  const reorderItemsInCollection = useCallback(
    async (
      spaceId: string,
      collectionId: string,
      activeItemId: string,
      overItemId: string,
    ): Promise<void> => {
      if (activeItemId === overItemId) {
        return;
      }
      const now = Date.now();

      await runMutation((current) => {
        const space = current.spaces.find((entry) => entry.id === spaceId);
        const collection = space?.collections.find((col) => col.id === collectionId);
        if (!collection) {
          return current;
        }

        const fromIndex = collection.items.findIndex((item) => item.id === activeItemId);
        const toIndex = collection.items.findIndex((item) => item.id === overItemId);
        if (fromIndex === -1 || toIndex === -1 || fromIndex === toIndex) {
          return current;
        }

        return {
          ...current,
          spaces: current.spaces.map((entry) => {
            if (entry.id !== spaceId) {
              return entry;
            }
            return {
              ...entry,
              updatedAt: now,
              collections: entry.collections.map((col) =>
                col.id === collectionId
                  ? {
                      ...col,
                      updatedAt: now,
                      items: moveArrayItem(col.items, fromIndex, toIndex),
                    }
                  : col,
              ),
            };
          }),
        };
      });
    },
    [runMutation],
  );

  const moveItemToCollection = useCallback(
    async (
      fromSpaceId: string,
      fromCollectionId: string,
      itemId: string,
      toSpaceId: string,
      toCollectionId: string,
      targetIndex?: number,
    ): Promise<void> => {
      const now = Date.now();

      await runMutation((current) => {
        const sourceSpace = current.spaces.find((space) => space.id === fromSpaceId);
        const targetSpace = current.spaces.find((space) => space.id === toSpaceId);
        const sourceCollection = sourceSpace?.collections.find(
          (col) => col.id === fromCollectionId,
        );
        const targetCollection = targetSpace?.collections.find((col) => col.id === toCollectionId);
        if (!sourceCollection || !targetCollection) {
          return current;
        }

        const sourceIndex = sourceCollection.items.findIndex((item) => item.id === itemId);
        if (sourceIndex === -1) {
          return current;
        }

        const movingItem = sourceCollection.items[sourceIndex];
        if (!movingItem) {
          return current;
        }

        if (fromSpaceId === toSpaceId && fromCollectionId === toCollectionId) {
          if (targetIndex === undefined) {
            return current;
          }
          const clampedTarget = Math.max(
            0,
            Math.min(sourceCollection.items.length - 1, targetIndex),
          );
          if (clampedTarget === sourceIndex) {
            return current;
          }
          return {
            ...current,
            spaces: current.spaces.map((space) => {
              if (space.id !== fromSpaceId) {
                return space;
              }
              return {
                ...space,
                updatedAt: now,
                collections: space.collections.map((col) =>
                  col.id === fromCollectionId
                    ? {
                        ...col,
                        updatedAt: now,
                        items: moveArrayItem(col.items, sourceIndex, clampedTarget),
                      }
                    : col,
                ),
              };
            }),
          };
        }

        return {
          ...current,
          spaces: current.spaces.map((space) => {
            const isSourceSpace = space.id === fromSpaceId;
            const isTargetSpace = space.id === toSpaceId;
            if (!isSourceSpace && !isTargetSpace) {
              return space;
            }

            return {
              ...space,
              updatedAt: now,
              collections: space.collections.map((col) => {
                if (isSourceSpace && col.id === fromCollectionId) {
                  return {
                    ...col,
                    updatedAt: now,
                    items: col.items.filter((item) => item.id !== itemId),
                  };
                }
                if (isTargetSpace && col.id === toCollectionId) {
                  return {
                    ...col,
                    updatedAt: now,
                    items: insertAt(col.items, [movingItem], targetIndex),
                  };
                }
                return col;
              }),
            };
          }),
        };
      });
    },
    [runMutation],
  );

  const importWorkspace = useCallback(
    async (rawJson: string, mode: ImportMode): Promise<OpenTabTabExportV1> => {
      const persisted = await importWorkspaceJson(rawJson, mode);
      setWorkspace(persisted);
      scheduleDebouncedAutoSync();
      return persisted;
    },
    [scheduleDebouncedAutoSync],
  );

  return {
    workspace,
    loading,
    addSpace,
    renameSpace,
    updateSpaceIcon,
    deleteSpace,
    reorderSpaces,
    addCollection,
    updateCollection,
    deleteCollection,
    removeCollectionTabs,
    reorderCollections,
    moveCollectionToSpace,
    addTab,
    addTabsToCollection,
    updateTab,
    addNote,
    updateNote,
    deleteItem,
    reorderItemsInCollection,
    moveItemToCollection,
    importWorkspace,
  };
}
