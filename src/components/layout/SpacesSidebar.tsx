import { DndContext, type DragEndEvent, closestCenter, useSensor, useSensors } from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  GripVertical,
  LayoutGrid,
  MoreHorizontal,
  PanelLeft,
  Pencil,
  Plus,
  RefreshCw,
  Settings,
  Smile,
  Trash2,
} from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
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
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { SafePointerSensor, parseDndId, toSpaceDndId } from "@/lib/dnd";
import { SPACE_ICONS, SpaceIcon } from "@/lib/icons";
import { cn } from "@/lib/utils";
import type { Space } from "@/types/schema";

export interface SpacesSidebarProps {
  spaces: readonly Space[];
  activeSpaceId: string | null;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onSelectSpace: (spaceId: string) => void;
  onAddSpace: (name: string, icon: string) => Promise<Space>;
  onRenameSpace: (spaceId: string, name: string) => Promise<void>;
  onUpdateSpaceIcon: (spaceId: string, icon: string) => Promise<void>;
  onDeleteSpace: (spaceId: string) => Promise<void>;
  onReorderSpaces: (activeSpaceId: string, overSpaceId: string) => Promise<void>;
  syncIndicator?: "idle" | "pending" | "error";
  onOpenSync: () => void;
  onOpenSettings: () => void;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  return target.isContentEditable || target.closest('[contenteditable="true"]') !== null;
}

function SpaceIconGrid({
  selectedIcon,
  onSelect,
}: {
  selectedIcon: string;
  onSelect: (iconId: string) => void;
}) {
  return (
    <fieldset className="m-0 grid grid-cols-7 gap-1.5 border-0 p-0" aria-label="Space icon">
      {SPACE_ICONS.map((entry) => {
        const selected = selectedIcon === entry.id;
        return (
          <button
            key={entry.id}
            type="button"
            aria-pressed={selected}
            aria-label={entry.label}
            title={entry.label}
            onClick={() => onSelect(entry.id)}
            className={cn(
              "flex size-9 cursor-pointer items-center justify-center rounded-lg border text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring outline-none",
              selected
                ? "border-primary bg-primary/10 text-foreground"
                : "border-transparent bg-muted/45",
            )}
          >
            <SpaceIcon iconId={entry.id} className="size-4" />
          </button>
        );
      })}
    </fieldset>
  );
}

interface SortableSpaceRowProps {
  space: Space;
  active: boolean;
  collapsed: boolean;
  canDelete: boolean;
  onSelect: (spaceId: string) => void;
  onRequestChangeIcon: (space: Space) => void;
  onRequestRename: (space: Space) => void;
  onRequestDelete: (space: Space) => void;
}

function SortableSpaceRow({
  space,
  active,
  collapsed,
  canDelete,
  onSelect,
  onRequestChangeIcon,
  onRequestRename,
  onRequestDelete,
}: SortableSpaceRowProps) {
  const [menuOpen, setMenuOpen] = useState(false);

  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: toSpaceDndId(space.id),
    data: { type: "space", spaceId: space.id },
  });

  const style = {
    transform: CSS.Translate.toString(transform),
    transition,
  };

  if (collapsed) {
    return (
      <div
        ref={setNodeRef}
        style={style}
        className={cn("flex justify-center", isDragging && "z-10 opacity-50")}
      >
        <button
          ref={setActivatorNodeRef}
          type="button"
          {...attributes}
          {...listeners}
          onClick={() => onSelect(space.id)}
          aria-label={space.name}
          aria-current={active ? "page" : undefined}
          title={space.name}
          className={cn(
            "flex size-9 cursor-pointer items-center justify-center rounded-lg transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
            active
              ? "bg-accent font-medium text-foreground shadow-2xs"
              : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
          )}
        >
          <SpaceIcon iconId={space.icon} className="size-4" />
        </button>
      </div>
    );
  }

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        "group/space relative flex items-center rounded-lg transition-colors",
        active
          ? "bg-accent text-foreground"
          : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
        isDragging && "z-10 bg-accent/90 opacity-60 shadow-sm",
      )}
    >
      <button
        ref={setActivatorNodeRef}
        type="button"
        {...attributes}
        {...listeners}
        aria-label={`Reorder space ${space.name}`}
        title="Drag to reorder space"
        className="inline-flex h-6 w-4 shrink-0 cursor-grab items-center justify-center rounded text-muted-foreground/50 opacity-0 transition-opacity group-hover/space:opacity-100 hover:text-muted-foreground active:cursor-grabbing focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring outline-none"
      >
        <GripVertical className="size-3.5" aria-hidden="true" />
      </button>

      <button
        type="button"
        onClick={() => onSelect(space.id)}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex h-9 min-w-0 flex-1 cursor-pointer items-center gap-2.5 pr-8 pl-0.5 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-lg select-none",
          active ? "font-medium text-foreground" : "font-normal",
        )}
      >
        <SpaceIcon iconId={space.icon} className="size-4 shrink-0" />
        <span className="truncate">{space.name}</span>
      </button>

      <div
        data-no-dnd="true"
        className={cn(
          "absolute top-1/2 right-1 -translate-y-1/2 transition-opacity",
          menuOpen
            ? "opacity-100"
            : "opacity-0 group-hover/space:opacity-100 group-focus-within/space:opacity-100",
        )}
      >
        <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
          <DropdownMenuTrigger
            aria-label={`Space options for ${space.name}`}
            className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-background/80 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring outline-none"
          >
            <MoreHorizontal className="size-3.5" aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="right">
            <DropdownMenuItem onClick={() => onRequestChangeIcon(space)}>
              <Smile aria-hidden="true" />
              Change icon
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onRequestRename(space)}>
              <Pencil aria-hidden="true" />
              Rename
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              disabled={!canDelete}
              onClick={() => onRequestDelete(space)}
            >
              <Trash2 aria-hidden="true" />
              Delete space
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}

/**
 * Left navigation sidebar managing Spaces (create, icon picker, rename, delete,
 * isolated vertical drag-and-drop reorder) and global Space switching shortcuts
 * (`Alt + ArrowUp/ArrowDown` and `Ctrl/Cmd + Shift + ArrowUp/ArrowDown`).
 */
export function SpacesSidebar({
  spaces,
  activeSpaceId,
  collapsed,
  onToggleCollapsed,
  onSelectSpace,
  onAddSpace,
  onRenameSpace,
  onUpdateSpaceIcon,
  onDeleteSpace,
  onReorderSpaces,
  syncIndicator = "idle",
  onOpenSync,
  onOpenSettings,
}: SpacesSidebarProps) {
  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState("");
  const [createIcon, setCreateIcon] = useState("compass");
  const createNameId = useId();

  const [renameTarget, setRenameTarget] = useState<Space | null>(null);
  const [renameValue, setRenameValue] = useState("");

  const [iconTarget, setIconTarget] = useState<Space | null>(null);
  const [iconValue, setIconValue] = useState("compass");

  const [deleteTarget, setDeleteTarget] = useState<Space | null>(null);

  const sensors = useSensors(
    useSensor(SafePointerSensor, {
      activationConstraint: { distance: 5 },
    }),
  );

  const spaceDndIds = useMemo(() => spaces.map((space) => toSpaceDndId(space.id)), [spaces]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (spaces.length <= 1) {
        return;
      }
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") {
        return;
      }

      const isAltSwitch = event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
      const isModShiftSwitch = (event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey;
      if (!isAltSwitch && !isModShiftSwitch) {
        return;
      }

      if (isEditableElement(document.activeElement) || document.querySelector('[role="dialog"]')) {
        return;
      }

      event.preventDefault();
      const currentIndex = spaces.findIndex((space) => space.id === activeSpaceId);
      const baseIndex = currentIndex === -1 ? 0 : currentIndex;
      const delta = event.key === "ArrowDown" ? 1 : -1;
      const nextIndex = (baseIndex + delta + spaces.length) % spaces.length;
      const nextSpace = spaces[nextIndex];
      if (nextSpace) {
        onSelectSpace(nextSpace.id);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeSpaceId, onSelectSpace, spaces]);

  const handleDragEnd = (event: DragEndEvent) => {
    const active = parseDndId(event.active.id);
    const over = parseDndId(event.over?.id);
    if (active?.kind === "space" && over?.kind === "space" && active.spaceId !== over.spaceId) {
      void onReorderSpaces(active.spaceId, over.spaceId);
    }
  };

  const openCreateDialog = () => {
    setCreateName("");
    setCreateIcon("compass");
    setCreateOpen(true);
  };

  const handleCreateSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = createName.trim();
    if (!trimmed) {
      return;
    }
    void onAddSpace(trimmed, createIcon)
      .then((created) => {
        onSelectSpace(created.id);
        setCreateOpen(false);
      })
      .catch(() => undefined);
  };

  const handleRenameSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!renameTarget) {
      return;
    }
    const trimmed = renameValue.trim();
    if (!trimmed) {
      return;
    }
    void onRenameSpace(renameTarget.id, trimmed)
      .then(() => {
        setRenameTarget(null);
      })
      .catch(() => undefined);
  };

  const handleIconSave = (nextIcon: string) => {
    setIconValue(nextIcon);
    if (!iconTarget) {
      return;
    }
    void onUpdateSpaceIcon(iconTarget.id, nextIcon)
      .then(() => {
        setIconTarget(null);
      })
      .catch(() => undefined);
  };

  return (
    <>
      <aside
        aria-label="Spaces sidebar"
        className={cn(
          "flex h-full shrink-0 flex-col border-r border-border bg-background transition-[width] duration-150",
          collapsed ? "w-14" : "w-64",
        )}
      >
        <div
          className={cn(
            "flex h-14 shrink-0 items-center border-b border-border/80",
            collapsed ? "justify-center px-2" : "justify-between px-4",
          )}
        >
          {!collapsed ? (
            <div className="flex items-center gap-2 overflow-hidden">
              <div className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-2xs">
                <LayoutGrid className="size-4" aria-hidden="true" />
              </div>
              <span className="truncate text-sm font-semibold tracking-tight text-foreground">
                Open TabTab
              </span>
            </div>
          ) : null}

          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onToggleCollapsed}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="text-muted-foreground hover:text-foreground"
          >
            <PanelLeft className="size-4" aria-hidden="true" />
          </Button>
        </div>

        <div
          className={cn(
            "flex shrink-0 items-center",
            collapsed ? "justify-center py-2.5" : "justify-between px-4 pt-4 pb-1.5",
          )}
        >
          {!collapsed ? (
            <span className="text-xs font-medium text-muted-foreground">Spaces</span>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={openCreateDialog}
            aria-label="Create space"
            title="New space"
            className="text-muted-foreground hover:text-foreground"
          >
            <Plus className="size-3.5" aria-hidden="true" />
          </Button>
        </div>

        <nav
          aria-label="Spaces"
          className={cn(
            "flex-1 overflow-y-auto py-1",
            collapsed ? "space-y-1 px-2" : "space-y-0.5 px-2",
          )}
        >
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
          >
            <SortableContext items={spaceDndIds} strategy={verticalListSortingStrategy}>
              {spaces.map((space) => (
                <SortableSpaceRow
                  key={space.id}
                  space={space}
                  active={space.id === activeSpaceId}
                  collapsed={collapsed}
                  canDelete={spaces.length > 1}
                  onSelect={onSelectSpace}
                  onRequestChangeIcon={(target) => {
                    setIconTarget(target);
                    setIconValue(target.icon);
                  }}
                  onRequestRename={(target) => {
                    setRenameTarget(target);
                    setRenameValue(target.name);
                  }}
                  onRequestDelete={setDeleteTarget}
                />
              ))}
            </SortableContext>
          </DndContext>
        </nav>

        <div
          className={cn(
            "mt-auto shrink-0 border-t border-border/80 p-2",
            collapsed ? "flex flex-col items-center gap-1" : "space-y-0.5",
          )}
        >
          <button
            type="button"
            onClick={onOpenSync}
            aria-label="Sync"
            title={
              syncIndicator === "error"
                ? "Sync & Backup (sync error)"
                : syncIndicator === "pending"
                  ? "Sync & Backup (changes pending)"
                  : "Sync & Backup"
            }
            className={cn(
              "relative flex cursor-pointer items-center rounded-lg text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring outline-none",
              collapsed ? "size-9 justify-center" : "h-9 w-full gap-2.5 px-2.5",
            )}
          >
            <span className="relative inline-flex shrink-0 items-center justify-center">
              <RefreshCw className="size-4 shrink-0" aria-hidden="true" />
              {syncIndicator !== "idle" ? (
                <span
                  aria-hidden="true"
                  className={cn(
                    "absolute -top-0.5 -right-0.5 size-2 rounded-full ring-2 ring-background",
                    syncIndicator === "error" ? "bg-destructive" : "bg-amber-500",
                  )}
                />
              ) : null}
            </span>
            {!collapsed ? <span className="truncate">Sync</span> : null}
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Settings"
            title="Settings"
            className={cn(
              "flex cursor-pointer items-center rounded-lg text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring outline-none",
              collapsed ? "size-9 justify-center" : "h-9 w-full gap-2.5 px-2.5",
            )}
          >
            <Settings className="size-4 shrink-0" aria-hidden="true" />
            {!collapsed ? <span className="truncate">Settings</span> : null}
          </button>
        </div>
      </aside>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-sm">
          <form onSubmit={handleCreateSubmit} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Create space</DialogTitle>
              <DialogDescription>
                Group related collections into a dedicated Space.
              </DialogDescription>
            </DialogHeader>

            <div className="grid gap-3">
              <div className="grid gap-1.5">
                <label htmlFor={createNameId} className="text-xs font-medium text-foreground">
                  Name
                </label>
                <Input
                  id={createNameId}
                  value={createName}
                  onChange={(event) => setCreateName(event.target.value)}
                  placeholder="e.g. Dev, Reading, Research"
                />
              </div>

              <div className="grid gap-1.5">
                <span className="text-xs font-medium text-foreground">Icon</span>
                <SpaceIconGrid selectedIcon={createIcon} onSelect={setCreateIcon} />
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={createName.trim().length === 0}>
                Create
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={renameTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setRenameTarget(null);
          }
        }}
      >
        <DialogContent className="max-w-sm">
          <form onSubmit={handleRenameSubmit} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Rename space</DialogTitle>
              <DialogDescription>Enter a new name for this Space.</DialogDescription>
            </DialogHeader>

            <Input
              aria-label="Space name"
              value={renameValue}
              onChange={(event) => setRenameValue(event.target.value)}
              placeholder="Space name"
            />

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setRenameTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={renameValue.trim().length === 0}>
                Save
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={iconTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setIconTarget(null);
          }
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Choose space icon</DialogTitle>
            <DialogDescription>
              Pick an icon for {iconTarget?.name ?? "this space"}.
            </DialogDescription>
          </DialogHeader>

          <SpaceIconGrid selectedIcon={iconValue} onSelect={handleIconSave} />
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteTarget(null);
          }
        }}
        title="Delete space?"
        description={
          deleteTarget
            ? `Delete "${deleteTarget.name}" and its ${deleteTarget.collections.length} collection${deleteTarget.collections.length === 1 ? "" : "s"}?`
            : ""
        }
        confirmLabel="Delete"
        onConfirm={() => {
          if (deleteTarget) {
            return onDeleteSpace(deleteTarget.id);
          }
          return undefined;
        }}
      />
    </>
  );
}
