import type { Active, ClientRect, DroppableContainer } from "@dnd-kit/core";
import { describe, expect, it } from "vitest";
import {
  isNoDndTarget,
  parseDndId,
  resolveWorkbenchDrop,
  toCollectionDndId,
  toItemDndId,
  toLiveTabDndId,
  toSpaceDndId,
  workbenchCollisionDetection,
} from "@/lib/dnd";
import { SPACE_ICONS, getSpaceIcon } from "@/lib/icons";
import { isSafeMarkdownHref } from "@/lib/markdown";
import type { Collection } from "@/types/schema";

const SAMPLE_COLLECTIONS: Collection[] = [
  {
    id: "col-pinned",
    name: "Pinned",
    pinned: true,
    createdAt: 1,
    updatedAt: 1,
    items: [
      {
        id: "tab-p1",
        type: "tab",
        title: "Pinned Tab",
        url: "https://example.com/pinned",
        createdAt: 1,
      },
    ],
  },
  {
    id: "col-1",
    name: "Dev",
    pinned: false,
    createdAt: 2,
    updatedAt: 2,
    items: [
      {
        id: "tab-1",
        type: "tab",
        title: "Docs",
        url: "https://example.com/docs",
        createdAt: 2,
      },
      {
        id: "note-1",
        type: "note",
        title: "Release Checklist",
        content: "- [ ] Ship",
        createdAt: 2,
        updatedAt: 2,
      },
    ],
  },
  {
    id: "col-empty",
    name: "Inbox",
    pinned: false,
    createdAt: 3,
    updatedAt: 3,
    items: [],
  },
];

describe("dnd prefixed ID helpers", () => {
  it("round-trips collection, item, live tab, and space IDs", () => {
    expect(parseDndId(toCollectionDndId("abc"))).toEqual({
      kind: "collection",
      collectionId: "abc",
    });
    expect(parseDndId(toItemDndId("item-1"))).toEqual({
      kind: "item",
      itemId: "item-1",
    });
    expect(parseDndId(toLiveTabDndId(42))).toEqual({
      kind: "live",
      tabId: 42,
    });
    expect(parseDndId(toSpaceDndId("space-9"))).toEqual({
      kind: "space",
      spaceId: "space-9",
    });
  });

  it("rejects empty, malformed, or unknown identifiers", () => {
    expect(parseDndId(null)).toBeNull();
    expect(parseDndId(undefined)).toBeNull();
    expect(parseDndId(123)).toBeNull();
    expect(parseDndId("col:")).toBeNull();
    expect(parseDndId("item:")).toBeNull();
    expect(parseDndId("live:")).toBeNull();
    expect(parseDndId("live:-1")).toBeNull();
    expect(parseDndId("live:abc")).toBeNull();
    expect(parseDndId("unknown:123")).toBeNull();
  });
});

describe("isNoDndTarget", () => {
  it("detects elements inside [data-no-dnd='true'] subtrees", () => {
    const insideNoDnd = {
      closest: (selector: string) => (selector === '[data-no-dnd="true"]' ? {} : null),
    };
    const outsideNoDnd = {
      closest: () => null,
    };

    expect(isNoDndTarget(insideNoDnd)).toBe(true);
    expect(isNoDndTarget(outsideNoDnd)).toBe(false);
    expect(isNoDndTarget(null)).toBe(false);
  });

  it("checks parentElement for text-node-like targets", () => {
    const textNodeLike = {
      parentElement: {
        closest: (selector: string) => (selector === '[data-no-dnd="true"]' ? {} : null),
      },
    };

    expect(isNoDndTarget(textNodeLike)).toBe(true);
  });
});

describe("resolveWorkbenchDrop", () => {
  it("reorders unpinned collections and refuses pinned targets", () => {
    expect(
      resolveWorkbenchDrop(
        toCollectionDndId("col-1"),
        toCollectionDndId("col-empty"),
        SAMPLE_COLLECTIONS,
      ),
    ).toEqual({
      type: "reorder-collection",
      activeCollectionId: "col-1",
      overCollectionId: "col-empty",
    });

    expect(
      resolveWorkbenchDrop(
        toCollectionDndId("col-1"),
        toCollectionDndId("col-pinned"),
        SAMPLE_COLLECTIONS,
      ),
    ).toBeNull();

    expect(
      resolveWorkbenchDrop(
        toCollectionDndId("col-pinned"),
        toCollectionDndId("col-1"),
        SAMPLE_COLLECTIONS,
      ),
    ).toBeNull();
  });

  it("reorders items within the same collection", () => {
    expect(
      resolveWorkbenchDrop(toItemDndId("tab-1"), toItemDndId("note-1"), SAMPLE_COLLECTIONS),
    ).toEqual({
      type: "reorder-item",
      collectionId: "col-1",
      activeItemId: "tab-1",
      overItemId: "note-1",
    });
  });

  it("moves items across collections onto a card index or empty collection", () => {
    expect(
      resolveWorkbenchDrop(toItemDndId("note-1"), toItemDndId("tab-p1"), SAMPLE_COLLECTIONS),
    ).toEqual({
      type: "move-item",
      fromCollectionId: "col-1",
      itemId: "note-1",
      toCollectionId: "col-pinned",
      targetIndex: 0,
    });

    expect(
      resolveWorkbenchDrop(
        toItemDndId("tab-1"),
        toCollectionDndId("col-empty"),
        SAMPLE_COLLECTIONS,
      ),
    ).toEqual({
      type: "move-item",
      fromCollectionId: "col-1",
      itemId: "tab-1",
      toCollectionId: "col-empty",
      targetIndex: undefined,
    });
  });

  it("resolves live browser tab drops onto exact card indices or collection containers", () => {
    expect(
      resolveWorkbenchDrop(toLiveTabDndId(10), toItemDndId("note-1"), SAMPLE_COLLECTIONS),
    ).toEqual({
      type: "stash-live-tab",
      tabId: 10,
      toCollectionId: "col-1",
      targetIndex: 1,
    });

    expect(
      resolveWorkbenchDrop(toLiveTabDndId(11), toCollectionDndId("col-empty"), SAMPLE_COLLECTIONS),
    ).toEqual({
      type: "stash-live-tab",
      tabId: 11,
      toCollectionId: "col-empty",
      targetIndex: undefined,
    });

    expect(
      resolveWorkbenchDrop(toLiveTabDndId(12), toCollectionDndId("col-pinned"), SAMPLE_COLLECTIONS),
    ).toEqual({
      type: "stash-live-tab",
      tabId: 12,
      toCollectionId: "col-pinned",
      targetIndex: undefined,
    });
  });
});

function makeRect(left: number, top: number, width: number, height: number): ClientRect {
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
  };
}

function makeDroppable(
  id: string,
  rect: ClientRect,
  data: Record<string, unknown>,
): DroppableContainer {
  return {
    id,
    key: id,
    disabled: false,
    node: { current: null },
    rect: { current: rect },
    data: { current: data },
  };
}

function makeActive(id: string, rect: ClientRect): Active {
  return {
    id,
    data: { current: {} },
    rect: { current: { initial: rect, translated: rect } },
  };
}

describe("workbenchCollisionDetection", () => {
  it("snaps grid-gap pointer hits inside a non-empty collection to the nearest item", () => {
    const colRect = makeRect(0, 0, 500, 200);
    const itemARect = makeRect(10, 10, 200, 80);
    const itemBRect = makeRect(240, 10, 200, 80);
    // Pointer sits in the gap between itemA (right=210) and itemB (left=240), closer to itemB.
    const pointer = { x: 232, y: 50 };
    const draggedRect = makeRect(180, 20, 100, 60);

    const droppableContainers: DroppableContainer[] = [
      makeDroppable(toCollectionDndId("col-1"), colRect, {
        type: "collection",
        collectionId: "col-1",
        pinned: false,
      }),
      makeDroppable(toItemDndId("tab-1"), itemARect, {
        type: "item",
        itemId: "tab-1",
        collectionId: "col-1",
      }),
      makeDroppable(toItemDndId("note-1"), itemBRect, {
        type: "item",
        itemId: "note-1",
        collectionId: "col-1",
      }),
    ];
    const droppableRects = new Map(
      droppableContainers.map((container) => [container.id, container.rect.current!]),
    );

    const collisions = workbenchCollisionDetection({
      active: makeActive(toItemDndId("tab-1"), draggedRect),
      collisionRect: draggedRect,
      droppableContainers,
      droppableRects,
      pointerCoordinates: pointer,
    });

    expect(collisions[0]?.id).toBe(toItemDndId("note-1"));
  });

  it("keeps the collection target when hovering an empty collection", () => {
    const emptyColRect = makeRect(0, 220, 500, 120);
    const draggedRect = makeRect(100, 250, 100, 60);
    const droppableContainers: DroppableContainer[] = [
      makeDroppable(toCollectionDndId("col-empty"), emptyColRect, {
        type: "collection",
        collectionId: "col-empty",
        pinned: false,
      }),
    ];
    const droppableRects = new Map(
      droppableContainers.map((container) => [container.id, container.rect.current!]),
    );

    const collisions = workbenchCollisionDetection({
      active: makeActive(toLiveTabDndId(99), draggedRect),
      collisionRect: draggedRect,
      droppableContainers,
      droppableRects,
      pointerCoordinates: { x: 150, y: 270 },
    });

    expect(collisions[0]?.id).toBe(toCollectionDndId("col-empty"));
  });

  it("returns no collisions when a live tab is released outside all collections", () => {
    const colRect = makeRect(0, 0, 500, 200);
    const draggedRect = makeRect(700, 50, 100, 60);
    const droppableContainers: DroppableContainer[] = [
      makeDroppable(toCollectionDndId("col-1"), colRect, {
        type: "collection",
        collectionId: "col-1",
        pinned: false,
      }),
    ];
    const droppableRects = new Map(
      droppableContainers.map((container) => [container.id, container.rect.current!]),
    );

    const collisions = workbenchCollisionDetection({
      active: makeActive(toLiveTabDndId(42), draggedRect),
      collisionRect: draggedRect,
      droppableContainers,
      droppableRects,
      pointerCoordinates: { x: 750, y: 80 },
    });

    expect(collisions).toEqual([]);
  });
});

describe("isSafeMarkdownHref", () => {
  it("allows http, https, and mailto URLs", () => {
    expect(isSafeMarkdownHref("https://example.com/docs?q=1#top")).toBe(true);
    expect(isSafeMarkdownHref("http://localhost:3000")).toBe(true);
    expect(isSafeMarkdownHref("mailto:hello@example.com")).toBe(true);
  });

  it("blocks dangerous schemes, control chars, and invalid URLs", () => {
    expect(isSafeMarkdownHref("javascript:alert(1)")).toBe(false);
    expect(isSafeMarkdownHref("JAVASCRIPT:alert(1)")).toBe(false);
    expect(isSafeMarkdownHref("vbscript:msgbox(1)")).toBe(false);
    expect(isSafeMarkdownHref("data:text/html,<script>alert(1)</script>")).toBe(false);
    expect(isSafeMarkdownHref("https://example.com/\u0000bad")).toBe(false);
    expect(isSafeMarkdownHref("/relative/path")).toBe(false);
    expect(isSafeMarkdownHref("")).toBe(false);
    expect(isSafeMarkdownHref(undefined)).toBe(false);
  });
});

describe("space icon registry", () => {
  it("defines unique icon IDs and falls back safely for unknown or prototype property IDs", () => {
    const ids = SPACE_ICONS.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThanOrEqual(24);
    expect(getSpaceIcon("code")).toBeDefined();
    expect(getSpaceIcon("nonexistent-icon-id")).toBe(getSpaceIcon("compass"));
    expect(getSpaceIcon("__proto__")).toBe(getSpaceIcon("compass"));
    expect(getSpaceIcon("constructor")).toBe(getSpaceIcon("compass"));
    expect(getSpaceIcon("toString")).toBe(getSpaceIcon("compass"));
  });
});
