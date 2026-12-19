import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { MoreVertical, Pencil, StickyNote, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { NoteModalMode } from "@/components/workspace/NoteModal";
import { type ItemDragData, toItemDndId } from "@/lib/dnd";
import { cn, stripMarkdown } from "@/lib/utils";
import type { CardDensity, SavedNoteItem } from "@/types/schema";

export interface NoteCardProps {
  item: SavedNoteItem;
  spaceId: string;
  collectionId: string;
  density: CardDensity;
  onOpenNote: (item: SavedNoteItem, initialMode: NoteModalMode) => void;
  onDelete: (itemId: string) => Promise<void>;
}

function NotePreviewText({
  title,
  snippet,
  compact,
}: {
  title: string;
  snippet: string;
  compact: boolean;
}) {
  if (compact) {
    if (!title && !snippet) {
      return (
        <span className="truncate text-[13px] italic text-amber-800/55 dark:text-amber-300/55">
          Empty note
        </span>
      );
    }
    return (
      <span className="line-clamp-1 text-[13px] leading-[1.25] font-medium text-amber-950 dark:text-amber-100">
        {title || snippet}
      </span>
    );
  }

  if (title && snippet) {
    return (
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-[13px] leading-tight font-medium text-amber-950 dark:text-amber-100">
          {title}
        </span>
        <span className="truncate text-xs leading-tight text-amber-900/70 dark:text-amber-200/70">
          {snippet}
        </span>
      </div>
    );
  }

  if (!title && snippet) {
    return (
      <span className="line-clamp-2 text-[13px] leading-[1.25] text-amber-950/90 dark:text-amber-100/90">
        {snippet}
      </span>
    );
  }

  if (title) {
    return (
      <span className="line-clamp-2 text-[13px] leading-[1.25] font-medium text-amber-950 dark:text-amber-100">
        {title}
      </span>
    );
  }

  return (
    <span className="text-[13px] italic text-amber-800/55 dark:text-amber-300/55">Empty note</span>
  );
}

/**
 * Shared warm sticky-note card surface reused by `<DragOverlay>` to maintain
 * an identical grid footprint (`h-[3.5rem]` / `h-[2.75rem]`) with `TabCard`.
 */
export function NoteCardSurface({
  item,
  density,
  className,
}: {
  item: SavedNoteItem;
  density: CardDensity;
  className?: string;
}) {
  const compact = density === "compact";
  const title = item.title.trim();
  const snippet = useMemo(() => stripMarkdown(item.content), [item.content]);

  return (
    <div
      className={cn(
        "flex items-center gap-2.5 rounded-lg border border-amber-200/85 bg-amber-50/95 shadow-md dark:border-amber-800/65 dark:bg-amber-950/50",
        compact ? "h-[2.75rem] px-2 py-1.5" : "h-[3.5rem] px-2.5 py-2",
        className,
      )}
    >
      <div
        className={cn(
          "flex shrink-0 items-center justify-center rounded-md bg-amber-200/65 text-amber-800 dark:bg-amber-900/55 dark:text-amber-300",
          compact ? "size-6" : "size-8",
        )}
      >
        <StickyNote className={compact ? "size-3.5" : "size-4"} aria-hidden="true" />
      </div>
      <div className="min-w-0 flex-1">
        <NotePreviewText title={title} snippet={snippet} compact={compact} />
      </div>
    </div>
  );
}

/**
 * Uniform-height Markdown Note card matching `TabCard`'s exact footprint so
 * grid rows stay aligned and drag-and-drop works identically across mixed cards.
 * Displays a smart 2-line stripped-Markdown preview and opens `NoteModal` on click.
 */
export function NoteCard({
  item,
  spaceId,
  collectionId,
  density,
  onOpenNote,
  onDelete,
}: NoteCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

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
  const trimmedTitle = item.title.trim();
  const snippet = useMemo(() => stripMarkdown(item.content), [item.content]);
  const hasContent = trimmedTitle.length > 0 || item.content.trim().length > 0;

  const handleOpen = () => {
    if (isDragging) {
      return;
    }
    onOpenNote(item, hasContent ? "preview" : "write");
  };

  return (
    <>
      <div
        ref={setNodeRef}
        style={style}
        className={cn(
          "group/card relative flex items-center rounded-lg border border-amber-200/80 bg-amber-50/90 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-colors hover:border-amber-300/85 hover:bg-amber-100/70 dark:border-amber-800/60 dark:bg-amber-950/35 dark:hover:border-amber-700/75 dark:hover:bg-amber-950/55",
          compact ? "h-[2.75rem]" : "h-[3.5rem]",
          isDragging && "z-10 opacity-35",
        )}
      >
        <button
          ref={setActivatorNodeRef}
          type="button"
          {...attributes}
          {...listeners}
          onClick={handleOpen}
          title={trimmedTitle || snippet || "Empty note"}
          className={cn(
            "flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring select-none",
            compact ? "px-2 py-1.5 pr-7" : "px-2.5 py-2 pr-7",
          )}
        >
          <div
            className={cn(
              "flex shrink-0 items-center justify-center rounded-md bg-amber-200/65 text-amber-800 dark:bg-amber-900/55 dark:text-amber-300",
              compact ? "size-6" : "size-8",
            )}
          >
            <StickyNote className={compact ? "size-3.5" : "size-4"} aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <NotePreviewText title={trimmedTitle} snippet={snippet} compact={compact} />
          </div>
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
              aria-label={`Actions for note ${trimmedTitle || "Untitled note"}`}
              onClick={(event) => event.stopPropagation()}
              className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md bg-amber-100/90 text-amber-900/75 transition-colors hover:bg-amber-200/80 hover:text-amber-950 focus-visible:ring-2 focus-visible:ring-ring outline-none dark:bg-amber-950/90 dark:text-amber-200/80 dark:hover:bg-amber-900/80 dark:hover:text-amber-100"
            >
              <MoreVertical className="size-3.5" aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => onOpenNote(item, "write")}>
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

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete note?"
        description={`Remove "${trimmedTitle || "Empty note"}" from this collection?`}
        confirmLabel="Delete"
        onConfirm={() => onDelete(item.id)}
      />
    </>
  );
}
