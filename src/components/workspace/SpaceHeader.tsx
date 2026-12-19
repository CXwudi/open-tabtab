import { Plus, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { Space } from "@/types/schema";

export interface SpaceHeaderProps {
  space: Space;
  onRenameSpace: (spaceId: string, name: string) => Promise<void>;
  onAddCollection: () => void;
  onOpenSearch: () => void;
}

/**
 * Sticky center-pane header showing the inline-editable active Space title,
 * quick Search trigger (`Cmd/Ctrl + J`), and `+ Add collection` button.
 */
export function SpaceHeader({
  space,
  onRenameSpace,
  onAddCollection,
  onOpenSearch,
}: SpaceHeaderProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [draftName, setDraftName] = useState(space.name);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const shortcutLabel = useMemo(() => {
    const isMac =
      typeof navigator !== "undefined" &&
      /(Mac|iPhone|iPod|iPad)/i.test(navigator.platform || navigator.userAgent);
    return isMac ? "⌘J" : "Ctrl+J";
  }, []);

  useEffect(() => {
    if (isEditing) {
      const frame = requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
      return () => cancelAnimationFrame(frame);
    }
    return undefined;
  }, [isEditing]);

  const startEditing = () => {
    setDraftName(space.name);
    setIsEditing(true);
  };

  const commitName = () => {
    const trimmed = draftName.trim();
    setIsEditing(false);
    if (!trimmed || trimmed === space.name) {
      setDraftName(space.name);
      return;
    }
    void onRenameSpace(space.id, trimmed);
  };

  const cancelEdit = () => {
    setDraftName(space.name);
    setIsEditing(false);
  };

  return (
    <header
      data-no-dnd="true"
      className="sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between gap-4 border-b border-border/80 bg-background/80 px-6 backdrop-blur-md"
    >
      <div className="min-w-0 flex-1">
        {isEditing ? (
          <input
            ref={inputRef}
            type="text"
            aria-label="Space name"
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
                cancelEdit();
              }
            }}
            className="h-8 w-full max-w-xs rounded-md border border-input bg-background px-2 text-lg font-semibold tracking-tight text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        ) : (
          <button
            type="button"
            onClick={startEditing}
            title="Click to rename space"
            className="max-w-full cursor-text truncate rounded-md px-1.5 py-0.5 text-left text-lg font-semibold tracking-tight text-foreground transition-colors hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring outline-none"
          >
            {space.name}
          </button>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-2.5">
        <Button
          type="button"
          variant="outline"
          size="default"
          onClick={onOpenSearch}
          className="h-8.5 gap-2 rounded-lg border-border/90 bg-background/90 px-3 text-muted-foreground hover:text-foreground"
        >
          <Search className="size-3.5" aria-hidden="true" />
          <span className="text-xs font-medium">Search Tabs</span>
          <kbd className="ml-1 inline-flex h-5 items-center rounded border border-border bg-muted/70 px-1.5 font-mono text-[10px] font-medium text-muted-foreground">
            {shortcutLabel}
          </kbd>
        </Button>

        <Button
          type="button"
          variant="outline"
          size="default"
          onClick={onAddCollection}
          className="h-8.5 gap-1.5 rounded-lg border-border/90 px-3 text-xs font-medium"
        >
          <Plus className="size-3.5" aria-hidden="true" />
          Add collection
        </Button>
      </div>
    </header>
  );
}
