import { SortableContext, rectSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  ChevronDown,
  ExternalLink,
  FolderInput,
  GripVertical,
  MoreVertical,
  Pin,
  PinOff,
  StickyNote,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ChromeColorPicker } from "@/components/workspace/ChromeColorPicker";
import { NoteCard } from "@/components/workspace/NoteCard";
import type { NoteModalMode } from "@/components/workspace/NoteModal";
import { TabCard } from "@/components/workspace/TabCard";
import type { UpdateCollectionPatch, UpdateTabPatch } from "@/hooks/useWorkspace";
import { type CollectionDragData, toCollectionDndId, toItemDndId } from "@/lib/dnd";
import { SpaceIcon } from "@/lib/icons";
import { cn } from "@/lib/utils";
import { CHROME_GROUP_COLOR_STYLES, openCollectionTabs } from "@/services/tab-groups";
import type { CardDensity, Collection, OpenTabMode, SavedNoteItem, Space } from "@/types/schema";

export interface CollectionCardProps {
  collection: Collection;
  spaceId: string;
  otherSpaces: readonly Space[];
  collapsed: boolean;
  isDropTarget: boolean;
  isHighlighted?: boolean;
  autoEdit?: boolean;
  density: CardDensity;
  openTabMode: OpenTabMode;
  openCollectionAsGroup: boolean;
  removeOnAltClick: boolean;
  onAutoEditHandled?: () => void;
  onToggleCollapsed: (collectionId: string) => void;
  onUpdateCollection: (collectionId: string, patch: UpdateCollectionPatch) => Promise<void>;
  onDeleteCollection: (collectionId: string) => Promise<void>;
  onRemoveCollectionTabs: (collectionId: string, itemIds: readonly string[]) => Promise<void>;
  onMoveCollectionToSpace: (collectionId: string, toSpaceId: string) => Promise<void>;
  onAddNote: (collectionId: string) => void;
  onOpenNote: (collectionId: string, note: SavedNoteItem, mode: NoteModalMode) => void;
  onUpdateTab: (collectionId: string, itemId: string, patch: UpdateTabPatch) => Promise<void>;
  onDeleteItem: (collectionId: string, itemId: string) => Promise<void>;
}

/**
 * Collapsible Collection section in the center workspace pane.
 *
 * DnD contract:
 * - Pinned collections disable only `draggable` (`disabled: { draggable: true, droppable: false }`)
 *   so they stay anchored at the top while still accepting dropped Tab/Note cards and live tabs.
 * - Inline title edits and action controls carry `data-no-dnd="true"` to keep `SafePointerSensor`
 *   from intercepting clicks or text selection.
 */
export function CollectionCard({
  collection,
  spaceId,
  otherSpaces,
  collapsed,
  isDropTarget,
  isHighlighted = false,
  autoEdit = false,
  density,
  openTabMode,
  openCollectionAsGroup,
  removeOnAltClick,
  onAutoEditHandled,
  onToggleCollapsed,
  onUpdateCollection,
  onDeleteCollection,
  onRemoveCollectionTabs,
  onMoveCollectionToSpace,
  onAddNote,
  onOpenNote,
  onUpdateTab,
  onDeleteItem,
}: CollectionCardProps) {
  const [isEditingName, setIsEditingName] = useState(autoEdit);
  const [draftName, setDraftName] = useState(collection.name);
  const [menuOpen, setMenuOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const prevAutoEditRef = useRef(autoEdit);

  const dragData: CollectionDragData = {
    type: "collection",
    collectionId: collection.id,
    pinned: collection.pinned,
  };

  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: toCollectionDndId(collection.id),
    disabled: { draggable: collection.pinned, droppable: false },
    data: dragData,
  });

  const style = {
    transform: CSS.Translate.toString(transform),
    transition,
  };

  const itemDndIds = useMemo(
    () => collection.items.map((item) => toItemDndId(item.id)),
    [collection.items],
  );

  const tabCount = useMemo(
    () => collection.items.reduce((count, item) => count + (item.type === "tab" ? 1 : 0), 0),
    [collection.items],
  );

  useEffect(() => {
    const becameAutoEdit = autoEdit && !prevAutoEditRef.current;
    prevAutoEditRef.current = autoEdit;

    if (autoEdit) {
      if (becameAutoEdit) {
        setDraftName(collection.name);
        setIsEditingName(true);
      }
      onAutoEditHandled?.();
    }
  }, [autoEdit, collection.name, onAutoEditHandled]);

  useEffect(() => {
    if (isEditingName) {
      const frame = requestAnimationFrame(() => {
        nameInputRef.current?.focus();
        nameInputRef.current?.select();
      });
      return () => cancelAnimationFrame(frame);
    }
    return undefined;
  }, [isEditingName]);

  const startEditingName = () => {
    setDraftName(collection.name);
    setIsEditingName(true);
  };

  const commitName = () => {
    const trimmed = draftName.trim();
    setIsEditingName(false);
    if (!trimmed || trimmed === collection.name) {
      setDraftName(collection.name);
      return;
    }
    void onUpdateCollection(collection.id, { name: trimmed });
  };

  const cancelNameEdit = () => {
    setDraftName(collection.name);
    setIsEditingName(false);
  };

  const handleOpenCollection = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (tabCount === 0) {
      return;
    }
    const isAlt = event.altKey;
    const isBackground = isAlt || event.metaKey || event.ctrlKey;

    void openCollectionTabs(collection, {
      openAsGroup: openCollectionAsGroup,
      openInBackground: isBackground,
    })
      .then((result) => {
        if (isAlt && removeOnAltClick && result.openedItemIds.length > 0) {
          return onRemoveCollectionTabs(collection.id, result.openedItemIds);
        }
        return undefined;
      })
      .catch(() => undefined);
  };

  const handleAddNoteClick = () => {
    if (collapsed) {
      onToggleCollapsed(collection.id);
    }
    onAddNote(collection.id);
  };

  const colorStyle = collection.color ? CHROME_GROUP_COLOR_STYLES[collection.color] : null;
  const compact = density === "compact";

  return (
    <>
      <section
        ref={setNodeRef}
        style={style}
        data-collection-id={collection.id}
        aria-label={collection.name}
        className={cn(
          "group/col rounded-xl transition-all",
          isDragging && "opacity-40",
          isDropTarget &&
            "bg-primary/[0.035] ring-2 ring-primary/35 ring-offset-4 ring-offset-background",
          isHighlighted &&
            !isDropTarget &&
            "bg-primary/[0.04] ring-2 ring-ring/70 ring-offset-4 ring-offset-background",
        )}
      >
        <div
          className={cn("flex items-center gap-1.5", compact ? "mb-1.5 min-h-7" : "mb-2.5 min-h-8")}
        >
          {collection.pinned ? (
            <span
              className="inline-flex size-6 shrink-0 items-center justify-center text-blue-500 dark:text-blue-400"
              title="Pinned collection"
            >
              <Pin className="size-3.5" aria-hidden="true" />
            </span>
          ) : (
            <button
              ref={setActivatorNodeRef}
              type="button"
              {...attributes}
              {...listeners}
              aria-label={`Reorder collection ${collection.name}`}
              title="Drag to reorder collection"
              className="inline-flex size-6 shrink-0 cursor-grab items-center justify-center rounded-md text-muted-foreground/45 transition-colors hover:bg-muted hover:text-muted-foreground active:cursor-grabbing focus-visible:ring-2 focus-visible:ring-ring outline-none"
            >
              <GripVertical className="size-4" aria-hidden="true" />
            </button>
          )}

          {colorStyle ? (
            <span
              className={cn("size-2.5 shrink-0 rounded-full", colorStyle.dotClass)}
              title={`Color: ${colorStyle.label}`}
              aria-hidden="true"
            />
          ) : null}

          <div className="flex min-w-0 items-center gap-1.5" data-no-dnd="true">
            {isEditingName ? (
              <input
                ref={nameInputRef}
                type="text"
                aria-label="Collection name"
                data-no-dnd="true"
                value={draftName}
                onChange={(event) => setDraftName(event.target.value)}
                onBlur={commitName}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    commitName();
                  } else if (event.key === "Escape") {
                    event.preventDefault();
                    cancelNameEdit();
                  }
                }}
                className="h-7 min-w-36 rounded-md border border-input bg-background px-2 text-sm font-semibold text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            ) : (
              <button
                type="button"
                onClick={startEditingName}
                title="Click to rename collection"
                className="max-w-full cursor-text truncate rounded-md px-1 py-0.5 text-left text-sm font-semibold text-foreground transition-colors hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring outline-none"
              >
                {collection.name}
              </button>
            )}

            <button
              type="button"
              onClick={() => onToggleCollapsed(collection.id)}
              aria-expanded={!collapsed}
              aria-label={collapsed ? `Expand ${collection.name}` : `Collapse ${collection.name}`}
              className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md px-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring outline-none"
            >
              <ChevronDown
                className={cn(
                  "size-3.5 transition-transform duration-150",
                  collapsed && "-rotate-90",
                )}
                aria-hidden="true"
              />
              <span className="tabular-nums text-[11px] text-muted-foreground/80">
                {collection.items.length}
              </span>
            </button>
          </div>

          <div
            data-no-dnd="true"
            className={cn(
              "ml-auto flex shrink-0 items-center gap-0.5 transition-opacity",
              menuOpen
                ? "opacity-100"
                : "opacity-0 group-hover/col:opacity-100 group-focus-within/col:opacity-100",
            )}
          >
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={handleAddNoteClick}
              aria-label={`Add note to ${collection.name}`}
              title="Add note"
            >
              <StickyNote className="size-3.5" aria-hidden="true" />
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              disabled={tabCount === 0}
              onClick={handleOpenCollection}
              aria-label={`Open tabs in ${collection.name}`}
              title={
                tabCount === 0
                  ? "No tabs to open"
                  : "Open collection (Ctrl/Cmd+Click background, Alt+Click open & remove)"
              }
            >
              <ExternalLink className="size-3.5" aria-hidden="true" />
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => setDeleteOpen(true)}
              aria-label={`Delete ${collection.name}`}
              title="Delete collection"
              className="hover:text-destructive"
            >
              <Trash2 className="size-3.5" aria-hidden="true" />
            </Button>

            <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
              <DropdownMenuTrigger
                aria-label={`More options for ${collection.name}`}
                className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring outline-none"
              >
                <MoreVertical className="size-3.5" aria-hidden="true" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuItem
                  onClick={() =>
                    void onUpdateCollection(collection.id, { pinned: !collection.pinned })
                  }
                >
                  {collection.pinned ? (
                    <>
                      <PinOff aria-hidden="true" />
                      Unpin
                    </>
                  ) : (
                    <>
                      <Pin aria-hidden="true" />
                      Pin to top
                    </>
                  )}
                </DropdownMenuItem>

                <DropdownMenuSeparator />

                <DropdownMenuGroup>
                  <DropdownMenuLabel>Color</DropdownMenuLabel>
                  <ChromeColorPicker
                    value={collection.color}
                    onSelect={(color) => {
                      void onUpdateCollection(collection.id, { color });
                      setMenuOpen(false);
                    }}
                    onClear={() => {
                      void onUpdateCollection(collection.id, { color: null });
                      setMenuOpen(false);
                    }}
                  />
                </DropdownMenuGroup>

                <DropdownMenuSeparator />

                {otherSpaces.length > 0 ? (
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger>
                      <FolderInput aria-hidden="true" />
                      Move to
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent>
                      {otherSpaces.map((targetSpace) => (
                        <DropdownMenuItem
                          key={targetSpace.id}
                          onClick={() => {
                            void onMoveCollectionToSpace(collection.id, targetSpace.id);
                            setMenuOpen(false);
                          }}
                        >
                          <SpaceIcon iconId={targetSpace.icon} />
                          <span className="truncate">{targetSpace.name}</span>
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                ) : (
                  <DropdownMenuItem disabled>
                    <FolderInput aria-hidden="true" />
                    Move to
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        {!collapsed ? (
          <SortableContext items={itemDndIds} strategy={rectSortingStrategy}>
            {collection.items.length > 0 ? (
              <div className={compact ? "grid-collections-compact" : "grid-collections"}>
                {collection.items.map((item) =>
                  item.type === "tab" ? (
                    <TabCard
                      key={item.id}
                      item={item}
                      spaceId={spaceId}
                      collectionId={collection.id}
                      density={density}
                      openTabMode={openTabMode}
                      removeOnAltClick={removeOnAltClick}
                      onUpdate={(itemId, patch) => onUpdateTab(collection.id, itemId, patch)}
                      onDelete={(itemId) => onDeleteItem(collection.id, itemId)}
                    />
                  ) : (
                    <NoteCard
                      key={item.id}
                      item={item}
                      spaceId={spaceId}
                      collectionId={collection.id}
                      density={density}
                      onOpenNote={(note, mode) => onOpenNote(collection.id, note, mode)}
                      onDelete={(itemId) => onDeleteItem(collection.id, itemId)}
                    />
                  ),
                )}
              </div>
            ) : (
              <div
                className={cn(
                  "flex min-h-[60px] items-center justify-center rounded-lg border border-dashed border-border/85 px-4 text-xs text-muted-foreground/75 transition-colors",
                  isDropTarget && "border-primary/65 bg-primary/5 text-primary",
                )}
              >
                Drop tabs or cards here, or click the note icon above to add a Markdown note
              </div>
            )}
          </SortableContext>
        ) : null}
      </section>

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete collection?"
        description={
          collection.items.length > 0
            ? `Delete "${collection.name}" and its ${collection.items.length} saved item${collection.items.length === 1 ? "" : "s"}?`
            : `Delete empty collection "${collection.name}"?`
        }
        confirmLabel="Delete"
        onConfirm={() => onDeleteCollection(collection.id)}
      />
    </>
  );
}
