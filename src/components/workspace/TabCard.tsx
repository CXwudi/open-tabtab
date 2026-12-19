import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { MoreVertical, Pencil, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { TabFavicon } from "@/components/workspace/TabFavicon";
import type { UpdateTabPatch } from "@/hooks/useWorkspace";
import { type ItemDragData, toItemDndId } from "@/lib/dnd";
import { cn } from "@/lib/utils";
import { openSavedTab } from "@/services/tab-groups";
import {
  type CardDensity,
  type OpenTabMode,
  type SavedTabItem,
  isAllowedTabUrl,
} from "@/types/schema";

export interface TabCardProps {
  item: SavedTabItem;
  spaceId: string;
  collectionId: string;
  density: CardDensity;
  openTabMode: OpenTabMode;
  removeOnAltClick: boolean;
  onUpdate: (itemId: string, patch: UpdateTabPatch) => Promise<void>;
  onDelete: (itemId: string) => Promise<void>;
}

/**
 * Shared visual surface for saved Tab cards, reused by `<DragOverlay>` so the
 * floating drag preview matches the resting card's exact dimensions.
 */
export function TabCardSurface({
  item,
  density,
  className,
}: {
  item: SavedTabItem;
  density: CardDensity;
  className?: string;
}) {
  const compact = density === "compact";
  return (
    <div
      className={cn(
        "flex items-center gap-2.5 rounded-lg border border-border/85 bg-card text-card-foreground shadow-md",
        compact ? "h-[2.75rem] px-2 py-1.5" : "h-[3.5rem] px-2.5 py-2",
        className,
      )}
    >
      <TabFavicon src={item.favIconUrl} size={compact ? "sm" : "lg"} />
      <span
        className={cn(
          "min-w-0 flex-1 text-[13px] leading-[1.25] font-medium text-foreground/90",
          compact ? "line-clamp-1" : "line-clamp-2",
        )}
      >
        {item.title || item.url}
      </span>
    </div>
  );
}

/**
 * Draggable saved Tab card inside a Collection grid.
 *
 * Click modifiers:
 * - Click: opens via `settings.openTabMode` (`newtab` or `replace`).
 * - Ctrl/Cmd + Click: opens in a background tab.
 * - Alt + Click: opens in a background tab and removes the card when
 *   `removeOnAltClick` is enabled.
 */
export function TabCard({
  item,
  spaceId,
  collectionId,
  density,
  openTabMode,
  removeOnAltClick,
  onUpdate,
  onDelete,
}: TabCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const titleInputId = useId();
  const urlInputId = useId();
  const faviconInputId = useId();

  const [editTitle, setEditTitle] = useState(item.title);
  const [editUrl, setEditUrl] = useState(item.url);
  const [editFavicon, setEditFavicon] = useState(item.favIconUrl ?? "");
  const [urlError, setUrlError] = useState<string | null>(null);

  const dragData: ItemDragData = {
    type: "item",
    itemId: item.id,
    collectionId,
    spaceId,
    item,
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
    id: toItemDndId(item.id),
    data: dragData,
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const compact = density === "compact";

  const openEditDialog = () => {
    setEditTitle(item.title);
    setEditUrl(item.url);
    setEditFavicon(item.favIconUrl ?? "");
    setUrlError(null);
    setEditOpen(true);
  };

  const handleCardClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (isDragging) {
      return;
    }

    const isAlt = event.altKey;
    const isBackground = isAlt || event.metaKey || event.ctrlKey;

    void openSavedTab(item, {
      openTabMode,
      openInBackground: isBackground,
    }).then((openedTabId) => {
      if (isAlt && removeOnAltClick && openedTabId !== null) {
        void onDelete(item.id);
      }
    });
  };

  const handleEditSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedUrl = editUrl.trim();
    if (!isAllowedTabUrl(trimmedUrl)) {
      setUrlError("Enter a valid browser URL (for example https://example.com).");
      return;
    }

    const trimmedTitle = editTitle.trim() || trimmedUrl;
    const trimmedFavicon = editFavicon.trim();

    void onUpdate(item.id, {
      title: trimmedTitle,
      url: trimmedUrl,
      favIconUrl: trimmedFavicon ? trimmedFavicon : null,
    }).then(() => {
      setEditOpen(false);
    });
  };

  return (
    <>
      <div
        ref={setNodeRef}
        style={style}
        className={cn(
          "group/card relative flex items-center rounded-lg border border-border/80 bg-card text-card-foreground shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-colors hover:border-border hover:bg-accent/55",
          compact ? "h-[2.75rem]" : "h-[3.5rem]",
          isDragging && "z-10 opacity-35",
        )}
      >
        <button
          ref={setActivatorNodeRef}
          type="button"
          {...attributes}
          {...listeners}
          onClick={handleCardClick}
          title={`${item.title || item.url}\n${item.url}`}
          className={cn(
            "flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring select-none",
            compact ? "px-2 py-1.5 pr-7" : "px-2.5 py-2 pr-7",
          )}
        >
          <TabFavicon src={item.favIconUrl} size={compact ? "sm" : "lg"} />
          <span
            className={cn(
              "min-w-0 flex-1 text-[13px] leading-[1.25] font-medium text-foreground/90",
              compact ? "line-clamp-1" : "line-clamp-2",
            )}
          >
            {item.title || item.url}
          </span>
        </button>

        <div
          data-no-dnd="true"
          className={cn(
            "absolute top-1/2 right-1 -translate-y-1/2 transition-opacity",
            menuOpen
              ? "opacity-100"
              : "opacity-0 group-hover/card:opacity-100 group-focus-within/card:opacity-100",
          )}
        >
          <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
            <DropdownMenuTrigger
              aria-label={`Actions for ${item.title || item.url}`}
              onClick={(event) => event.stopPropagation()}
              className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md bg-card/90 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring outline-none"
            >
              <MoreVertical className="size-3.5" aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={openEditDialog}>
                <Pencil aria-hidden="true" />
                Edit
              </DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onClick={() => setDeleteOpen(true)}>
                <Trash2 aria-hidden="true" />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="max-w-md">
          <form onSubmit={handleEditSubmit} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Edit tab</DialogTitle>
              <DialogDescription>Update the title, URL, or optional icon URL.</DialogDescription>
            </DialogHeader>

            <div className="grid gap-3">
              <div className="grid gap-1.5">
                <label htmlFor={titleInputId} className="text-xs font-medium text-foreground">
                  Title
                </label>
                <Input
                  id={titleInputId}
                  value={editTitle}
                  onChange={(event) => setEditTitle(event.target.value)}
                  placeholder="Tab title"
                />
              </div>

              <div className="grid gap-1.5">
                <label htmlFor={urlInputId} className="text-xs font-medium text-foreground">
                  URL
                </label>
                <Input
                  id={urlInputId}
                  value={editUrl}
                  onChange={(event) => {
                    setEditUrl(event.target.value);
                    if (urlError) {
                      setUrlError(null);
                    }
                  }}
                  placeholder="https://example.com"
                  aria-invalid={urlError !== null}
                />
                {urlError ? <span className="text-xs text-destructive">{urlError}</span> : null}
              </div>

              <div className="grid gap-1.5">
                <label htmlFor={faviconInputId} className="text-xs font-medium text-foreground">
                  Favicon URL (optional)
                </label>
                <Input
                  id={faviconInputId}
                  value={editFavicon}
                  onChange={(event) => setEditFavicon(event.target.value)}
                  placeholder="https://example.com/favicon.ico"
                />
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditOpen(false)}>
                Cancel
              </Button>
              <Button type="submit">Save changes</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete tab?"
        description={`Remove "${item.title || item.url}" from this collection?`}
        confirmLabel="Delete"
        onConfirm={() => onDelete(item.id)}
      />
    </>
  );
}
