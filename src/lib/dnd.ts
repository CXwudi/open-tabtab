import {
  type CollisionDetection,
  PointerSensor,
  type PointerSensorOptions,
  type UniqueIdentifier,
  closestCenter,
  closestCorners,
  pointerWithin,
} from "@dnd-kit/core";
import type { PointerEvent } from "react";
import type { LiveTab } from "@/services/tab-groups";
import type { Collection, CollectionItem } from "@/types/schema";

export const DND_PREFIX = {
  COLLECTION: "col:",
  ITEM: "item:",
  LIVE: "live:",
  SPACE: "space:",
} as const;

export type ParsedDndId =
  | { kind: "collection"; collectionId: string }
  | { kind: "item"; itemId: string }
  | { kind: "live"; tabId: number }
  | { kind: "space"; spaceId: string };

export interface CollectionDragData {
  type: "collection";
  collectionId: string;
  pinned: boolean;
}

export interface ItemDragData {
  type: "item";
  itemId: string;
  collectionId: string;
  spaceId: string;
  item: CollectionItem;
}

export interface LiveTabDragData {
  type: "live";
  tab: LiveTab;
}

export interface SpaceDragData {
  type: "space";
  spaceId: string;
}

export type WorkbenchDragData = CollectionDragData | ItemDragData | LiveTabDragData;

export function toCollectionDndId(collectionId: string): string {
  return `${DND_PREFIX.COLLECTION}${collectionId}`;
}

export function toItemDndId(itemId: string): string {
  return `${DND_PREFIX.ITEM}${itemId}`;
}

export function toLiveTabDndId(tabId: number): string {
  return `${DND_PREFIX.LIVE}${tabId}`;
}

export function toSpaceDndId(spaceId: string): string {
  return `${DND_PREFIX.SPACE}${spaceId}`;
}

/**
 * Parses a prefixed `@dnd-kit` identifier (`col:`, `item:`, `live:`, `space:`)
 * back into its typed domain entity, returning `null` for unrecognized values.
 */
export function parseDndId(id: UniqueIdentifier | null | undefined): ParsedDndId | null {
  if (typeof id !== "string") {
    return null;
  }

  if (id.startsWith(DND_PREFIX.COLLECTION)) {
    const collectionId = id.slice(DND_PREFIX.COLLECTION.length);
    return collectionId ? { kind: "collection", collectionId } : null;
  }

  if (id.startsWith(DND_PREFIX.ITEM)) {
    const itemId = id.slice(DND_PREFIX.ITEM.length);
    return itemId ? { kind: "item", itemId } : null;
  }

  if (id.startsWith(DND_PREFIX.LIVE)) {
    const rawTabId = id.slice(DND_PREFIX.LIVE.length);
    const tabId = Number(rawTabId);
    return rawTabId.length > 0 && Number.isInteger(tabId) && tabId >= 0
      ? { kind: "live", tabId }
      : null;
  }

  if (id.startsWith(DND_PREFIX.SPACE)) {
    const spaceId = id.slice(DND_PREFIX.SPACE.length);
    return spaceId ? { kind: "space", spaceId } : null;
  }

  return null;
}

interface ClosestCapable {
  closest: (selector: string) => unknown;
}

function hasClosest(value: unknown): value is ClosestCapable {
  return (
    typeof value === "object" &&
    value !== null &&
    "closest" in value &&
    typeof value.closest === "function"
  );
}

/**
 * Checks whether a pointer target lies inside a `[data-no-dnd="true"]` subtree
 * so interactive controls never accidentally trigger drags.
 */
export function isNoDndTarget(target: unknown): boolean {
  if (typeof target !== "object" || target === null) {
    return false;
  }

  if (hasClosest(target)) {
    return target.closest('[data-no-dnd="true"]') !== null;
  }

  if ("parentElement" in target && hasClosest(target.parentElement)) {
    return target.parentElement.closest('[data-no-dnd="true"]') !== null;
  }

  return false;
}

/**
 * Safely extracts `altKey` from a DOM activator event without type assertions.
 */
export function hasEventAltKey(event: Event | null | undefined): boolean {
  if (!event || typeof event !== "object") {
    return false;
  }
  return "altKey" in event && event.altKey === true;
}

function isPinnedContainerData(raw: unknown): boolean {
  return typeof raw === "object" && raw !== null && "pinned" in raw && raw.pinned === true;
}

function getContainerCollectionId(raw: unknown): string | null {
  if (
    typeof raw === "object" &&
    raw !== null &&
    "collectionId" in raw &&
    typeof raw.collectionId === "string"
  ) {
    return raw.collectionId;
  }
  return null;
}

/**
 * Custom PointerSensor that enforces the `[data-no-dnd="true"]` opt-out rule
 * and restricts drags to primary mouse button / touch presses. Interactive
 * controls (inline inputs, menus, action buttons, dialogs) mark themselves with
 * `data-no-dnd="true"` so clicks and text selection never start a drag.
 */
export class SafePointerSensor extends PointerSensor {
  static override activators = [
    {
      eventName: "onPointerDown" as const,
      handler: ({ nativeEvent: event }: PointerEvent, options: PointerSensorOptions): boolean => {
        if (!event.isPrimary || event.button !== 0 || isNoDndTarget(event.target)) {
          return false;
        }
        options.onActivation?.({ event });
        return true;
      },
    },
  ];
}

/**
 * Unified collision strategy for the 3-pane workbench `<DndContext>`:
 * - Collection drags (`col:*`): restrict candidates strictly to unpinned `col:*`
 *   containers and resolve via `closestCenter` so collections never collide with
 *   cards or pinned sections.
 * - Live-tab drags (`live:*`): require `pointerWithin` over an `item:*` or `col:*`
 *   target (preferring `item:*` over its parent `col:*` for exact insertion
 *   indexing) with no viewport-wide fallback, so releasing a live tab back inside
 *   `SessionSidebar` cancels cleanly instead of stashing into a nearby collection.
 * - Saved-card drags (`item:*`): run `pointerWithin` first (preferring `item:*`
 *   over parent `col:*`), falling back to `closestCorners` across `item:*`/`col:*`
 *   when the pointer sits in the margin between collections.
 */
export const workbenchCollisionDetection: CollisionDetection = (args) => {
  const activeParsed = parseDndId(args.active.id);
  if (!activeParsed) {
    return closestCenter(args);
  }

  if (activeParsed.kind === "collection") {
    const unpinnedCollections = args.droppableContainers.filter((container) => {
      const parsed = parseDndId(container.id);
      if (parsed?.kind !== "collection") {
        return false;
      }
      return !isPinnedContainerData(container.data.current);
    });

    return closestCenter({
      ...args,
      droppableContainers: unpinnedCollections,
    });
  }

  if (activeParsed.kind === "item" || activeParsed.kind === "live") {
    const itemAndCollectionContainers = args.droppableContainers.filter((container) => {
      const parsed = parseDndId(container.id);
      return parsed?.kind === "item" || parsed?.kind === "collection";
    });

    const pointerCollisions = pointerWithin({
      ...args,
      droppableContainers: itemAndCollectionContainers,
    });

    if (pointerCollisions.length > 0) {
      const itemHits = pointerCollisions.filter(
        (collision) => parseDndId(collision.id)?.kind === "item",
      );
      if (itemHits.length > 0) {
        return itemHits;
      }

      // Pointer is inside a collection container's grid gap/padding: if that collection has
      // visible item drop targets, snap to the nearest item in that collection so sorting and
      // gap drops stay smooth instead of resetting animations or appending to the end.
      const firstHit = pointerCollisions[0];
      const hitCollection = parseDndId(firstHit?.id);
      if (hitCollection?.kind === "collection") {
        const itemsInHitCollection = itemAndCollectionContainers.filter(
          (container) =>
            parseDndId(container.id)?.kind === "item" &&
            getContainerCollectionId(container.data.current) === hitCollection.collectionId,
        );
        if (itemsInHitCollection.length > 0) {
          return closestCenter({
            ...args,
            droppableContainers: itemsInHitCollection,
          });
        }
      }

      return pointerCollisions;
    }

    if (activeParsed.kind === "live") {
      return [];
    }

    const cornerCollisions = closestCorners({
      ...args,
      droppableContainers: itemAndCollectionContainers,
    });
    const cornerItemHits = cornerCollisions.filter(
      (collision) => parseDndId(collision.id)?.kind === "item",
    );
    if (cornerItemHits.length > 0) {
      return cornerItemHits;
    }
    return cornerCollisions;
  }

  return closestCenter(args);
};

export type ResolvedWorkbenchDrop =
  | { type: "reorder-collection"; activeCollectionId: string; overCollectionId: string }
  | {
      type: "reorder-item";
      collectionId: string;
      activeItemId: string;
      overItemId: string;
    }
  | {
      type: "move-item";
      fromCollectionId: string;
      itemId: string;
      toCollectionId: string;
      targetIndex: number | undefined;
    }
  | {
      type: "stash-live-tab";
      tabId: number;
      toCollectionId: string;
      targetIndex: number | undefined;
    };

function findItemLocation(
  collections: readonly Collection[],
  itemId: string,
): { collectionId: string; index: number } | null {
  for (const collection of collections) {
    const index = collection.items.findIndex((item) => item.id === itemId);
    if (index !== -1) {
      return { collectionId: collection.id, index };
    }
  }
  return null;
}

/**
 * Resolves a completed workbench drag (`activeId` -> `overId`) into a concrete
 * domain mutation against the active Space's collections. Pure helper kept
 * decoupled from React/DOM state so all four drag workflows are unit-testable.
 */
export function resolveWorkbenchDrop(
  activeId: UniqueIdentifier,
  overId: UniqueIdentifier | null | undefined,
  collections: readonly Collection[],
): ResolvedWorkbenchDrop | null {
  const active = parseDndId(activeId);
  const over = parseDndId(overId);
  if (!active || !over) {
    return null;
  }

  if (active.kind === "collection") {
    if (over.kind !== "collection" || active.collectionId === over.collectionId) {
      return null;
    }
    const activeCol = collections.find((col) => col.id === active.collectionId);
    const overCol = collections.find((col) => col.id === over.collectionId);
    if (!activeCol || !overCol || activeCol.pinned || overCol.pinned) {
      return null;
    }
    return {
      type: "reorder-collection",
      activeCollectionId: active.collectionId,
      overCollectionId: over.collectionId,
    };
  }

  if (active.kind === "item") {
    const source = findItemLocation(collections, active.itemId);
    if (!source) {
      return null;
    }

    if (over.kind === "item") {
      if (active.itemId === over.itemId) {
        return null;
      }
      const target = findItemLocation(collections, over.itemId);
      if (!target) {
        return null;
      }

      if (source.collectionId === target.collectionId) {
        return {
          type: "reorder-item",
          collectionId: source.collectionId,
          activeItemId: active.itemId,
          overItemId: over.itemId,
        };
      }

      return {
        type: "move-item",
        fromCollectionId: source.collectionId,
        itemId: active.itemId,
        toCollectionId: target.collectionId,
        targetIndex: target.index,
      };
    }

    if (over.kind === "collection") {
      const targetCollection = collections.find((col) => col.id === over.collectionId);
      if (!targetCollection) {
        return null;
      }
      if (source.collectionId === over.collectionId) {
        return null;
      }
      return {
        type: "move-item",
        fromCollectionId: source.collectionId,
        itemId: active.itemId,
        toCollectionId: over.collectionId,
        targetIndex: undefined,
      };
    }

    return null;
  }

  if (active.kind === "live") {
    if (over.kind === "item") {
      const target = findItemLocation(collections, over.itemId);
      if (!target) {
        return null;
      }
      return {
        type: "stash-live-tab",
        tabId: active.tabId,
        toCollectionId: target.collectionId,
        targetIndex: target.index,
      };
    }

    if (over.kind === "collection") {
      const targetCollection = collections.find((col) => col.id === over.collectionId);
      if (!targetCollection) {
        return null;
      }
      return {
        type: "stash-live-tab",
        tabId: active.tabId,
        toCollectionId: over.collectionId,
        targetIndex: undefined,
      };
    }

    return null;
  }

  return null;
}
