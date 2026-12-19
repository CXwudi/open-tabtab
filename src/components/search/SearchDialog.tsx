import { ChevronRight, CornerDownLeft, Layers, Search, StickyNote, X } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { TabFavicon } from "@/components/workspace/TabFavicon";
import { SpaceIcon } from "@/lib/icons";
import { DEFAULT_RESULT_LIMIT, type SearchResult, searchWorkspace } from "@/lib/search";
import { cn } from "@/lib/utils";
import { CHROME_GROUP_COLOR_STYLES, openSavedTab } from "@/services/tab-groups";
import type { OpenTabMode, OpenTabTabExportV1, SavedNoteItem } from "@/types/schema";

export interface SearchDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspace: OpenTabTabExportV1;
  activeSpaceId: string;
  openTabMode: OpenTabMode;
  removeOnAltClick: boolean;
  onDeleteTab: (spaceId: string, collectionId: string, itemId: string) => Promise<void>;
  onSelectSpace: (spaceId: string) => void;
  onRevealCollection: (spaceId: string, collectionId: string) => void;
  onOpenNote: (spaceId: string, collectionId: string, note: SavedNoteItem) => void;
}

interface ActivationModifiers {
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
}

function ResultLeadingIcon({ result }: { result: SearchResult }) {
  switch (result.kind) {
    case "tab":
      return <TabFavicon src={result.item.favIconUrl} size="md" />;
    case "note":
      return (
        <div className="flex size-7 shrink-0 items-center justify-center rounded-md bg-amber-200/70 text-amber-800 dark:bg-amber-900/55 dark:text-amber-300">
          <StickyNote className="size-3.5" aria-hidden="true" />
        </div>
      );
    case "collection": {
      const colorStyle = result.collection.color
        ? CHROME_GROUP_COLOR_STYLES[result.collection.color]
        : null;
      return (
        <div className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted/75 text-muted-foreground">
          {colorStyle ? (
            <span className={cn("size-2.5 rounded-full", colorStyle.dotClass)} aria-hidden="true" />
          ) : (
            <Layers className="size-3.5" aria-hidden="true" />
          )}
        </div>
      );
    }
    case "space":
      return (
        <div className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted/75 text-foreground/85">
          <SpaceIcon iconId={result.space.icon} className="size-3.5" />
        </div>
      );
  }
}

function ResultTypeBadge({
  result,
  isCurrentSpace,
}: {
  result: SearchResult;
  isCurrentSpace: boolean;
}) {
  switch (result.kind) {
    case "tab":
      return (
        <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
          Tab
        </span>
      );
    case "note":
      return (
        <span className="shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:bg-amber-950/80 dark:text-amber-300">
          Note
        </span>
      );
    case "collection":
      return (
        <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
          Collection
        </span>
      );
    case "space":
      return (
        <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
          {isCurrentSpace ? "Current space" : "Space"}
        </span>
      );
  }
}

function ResultSubtitle({ result }: { result: SearchResult }) {
  switch (result.kind) {
    case "tab":
      return (
        <span className="min-w-0 truncate text-xs text-muted-foreground">{result.subtitle}</span>
      );
    case "note":
      return (
        <span className="min-w-0 truncate text-xs text-muted-foreground">
          {result.snippet || "Empty note"}
        </span>
      );
    case "collection":
      return (
        <span className="min-w-0 truncate text-xs text-muted-foreground">
          {result.itemCount} {result.itemCount === 1 ? "item" : "items"}
        </span>
      );
    case "space":
      return (
        <span className="min-w-0 truncate text-xs text-muted-foreground">
          {result.collectionCount} {result.collectionCount === 1 ? "collection" : "collections"}
        </span>
      );
  }
}

function ResultBreadcrumb({ result }: { result: SearchResult }) {
  if (result.kind === "space") {
    return null;
  }

  if (result.kind === "collection") {
    return (
      <span className="inline-flex max-w-44 shrink-0 items-center gap-1 text-[11px] text-muted-foreground/85">
        <SpaceIcon iconId={result.spaceIcon} className="size-3 shrink-0" />
        <span className="truncate">{result.spaceName}</span>
      </span>
    );
  }

  return (
    <span className="inline-flex max-w-52 shrink-0 items-center gap-1 text-[11px] text-muted-foreground/85">
      <span className="truncate">{result.spaceName}</span>
      <ChevronRight className="size-3 shrink-0 opacity-60" aria-hidden="true" />
      <span className="truncate">{result.collectionName}</span>
    </span>
  );
}

function SearchDialogSession({
  onOpenChange,
  workspace,
  activeSpaceId,
  openTabMode,
  removeOnAltClick,
  onDeleteTab,
  onSelectSpace,
  onRevealCollection,
  onOpenNote,
}: Omit<SearchDialogProps, "open">) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  const resultsListId = useId();
  const optionIdPrefix = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const results = useMemo(
    () => searchWorkspace(workspace, query, { activeSpaceId }),
    [workspace, query, activeSpaceId],
  );

  const clampedIndex = results.length === 0 ? -1 : Math.min(activeIndex, results.length - 1);
  const activeResult = clampedIndex >= 0 ? results[clampedIndex] : undefined;
  const activeOptionId = clampedIndex >= 0 ? `${optionIdPrefix}-${clampedIndex}` : undefined;

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (!activeResult) {
      return;
    }
    const element = optionRefs.current.get(activeResult.id);
    if (element && typeof element.scrollIntoView === "function") {
      element.scrollIntoView({ block: "nearest" });
    }
  }, [activeResult]);

  const activateResult = useCallback(
    (result: SearchResult, modifiers: ActivationModifiers) => {
      switch (result.kind) {
        case "tab": {
          const isAlt = modifiers.altKey;
          const isBackground = isAlt || modifiers.ctrlKey || modifiers.metaKey;
          onOpenChange(false);
          void openSavedTab(result.item, {
            openTabMode,
            openInBackground: isBackground,
          })
            .then((openedTabId) => {
              if (isAlt && removeOnAltClick && openedTabId !== null) {
                return onDeleteTab(result.spaceId, result.collectionId, result.item.id);
              }
              return undefined;
            })
            .catch(() => undefined);
          return;
        }
        case "note": {
          onOpenChange(false);
          onOpenNote(result.spaceId, result.collectionId, result.item);
          return;
        }
        case "collection": {
          onOpenChange(false);
          onRevealCollection(result.spaceId, result.collection.id);
          return;
        }
        case "space": {
          onOpenChange(false);
          onSelectSpace(result.space.id);
          return;
        }
      }
    },
    [
      onDeleteTab,
      onOpenChange,
      onOpenNote,
      onRevealCollection,
      onSelectSpace,
      openTabMode,
      removeOnAltClick,
    ],
  );

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) {
      return;
    }

    if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "j") {
      event.preventDefault();
      onOpenChange(false);
      return;
    }

    if (results.length === 0) {
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % results.length);
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((prev) => (prev - 1 + results.length) % results.length);
      return;
    }

    // Only intercept Enter when the search input itself is focused; let focused buttons (Clear or
    // Tab-focused result items) execute their own native click handler.
    if (event.key === "Enter" && activeResult && event.target === inputRef.current) {
      event.preventDefault();
      activateResult(activeResult, {
        altKey: event.altKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
      });
    }
  };

  const trimmedQuery = query.trim();

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        onKeyDown={handleKeyDown}
        className="top-[14vh] max-w-xl translate-y-0 gap-0 overflow-hidden p-0 shadow-2xl"
      >
        <DialogTitle className="sr-only">Search Open TabTab</DialogTitle>

        <div className="flex items-center gap-2.5 border-b border-border px-4 py-3">
          <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-autocomplete="list"
            aria-label="Search tabs, notes, collections, and spaces"
            aria-controls={resultsListId}
            aria-activedescendant={activeOptionId}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            placeholder="Search tabs, URLs, notes, collections, or spaces..."
            className="h-7 min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground/75"
          />
          {query.length > 0 ? (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setActiveIndex(0);
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
              className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          ) : null}
          <kbd className="hidden shrink-0 items-center rounded border border-border bg-muted/70 px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground sm:inline-flex">
            Esc
          </kbd>
        </div>

        <div className="max-h-[56vh] overflow-y-auto p-2">
          <div className="flex items-center justify-between px-2 pt-0.5 pb-1.5 text-[11px] font-medium text-muted-foreground">
            <span>
              {trimmedQuery.length === 0
                ? "Quick jump"
                : results.length >= DEFAULT_RESULT_LIMIT
                  ? `Showing top ${DEFAULT_RESULT_LIMIT} results`
                  : `${results.length} ${results.length === 1 ? "result" : "results"}`}
            </span>
            {trimmedQuery.length === 0 ? (
              <span className="text-muted-foreground/75">
                Searching across all spaces &amp; Markdown notes
              </span>
            ) : null}
          </div>

          {results.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-4 py-10 text-center">
              <p className="text-sm font-medium text-foreground">
                {trimmedQuery.length > 0 ? `No matches for "${trimmedQuery}"` : "Nothing saved yet"}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {trimmedQuery.length > 0
                  ? "Try fewer keywords or search by domain, note text, or space name."
                  : "Save tabs or create Markdown notes in any Space to search them instantly."}
              </p>
            </div>
          ) : (
            <ul id={resultsListId} aria-label="Search results" className="space-y-0.5">
              {results.map((result, index) => {
                const isActive = index === clampedIndex;
                const optionId = `${optionIdPrefix}-${index}`;
                const displayTitle =
                  result.kind === "note" ? result.title || "Untitled note" : result.title;

                return (
                  <li key={result.id}>
                    <button
                      ref={(node) => {
                        if (node) {
                          optionRefs.current.set(result.id, node);
                        } else {
                          optionRefs.current.delete(result.id);
                        }
                      }}
                      id={optionId}
                      aria-current={isActive ? "true" : undefined}
                      type="button"
                      data-active={isActive ? "true" : undefined}
                      onFocus={() => {
                        if (activeIndex !== index) {
                          setActiveIndex(index);
                        }
                      }}
                      onMouseMove={() => {
                        if (activeIndex !== index) {
                          setActiveIndex(index);
                        }
                      }}
                      onClick={(event) => {
                        activateResult(result, {
                          altKey: event.altKey,
                          ctrlKey: event.ctrlKey,
                          metaKey: event.metaKey,
                        });
                      }}
                      className={cn(
                        "flex w-full cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors outline-none",
                        isActive ? "bg-accent text-accent-foreground" : "hover:bg-accent/50",
                      )}
                    >
                      <ResultLeadingIcon result={result} />

                      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <div className="flex items-center gap-2">
                          <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">
                            {displayTitle}
                          </span>
                          <ResultTypeBadge
                            result={result}
                            isCurrentSpace={
                              result.kind === "space" && result.space.id === activeSpaceId
                            }
                          />
                        </div>

                        <div className="flex items-center justify-between gap-3">
                          <ResultSubtitle result={result} />
                          <ResultBreadcrumb result={result} />
                        </div>
                      </div>

                      {isActive ? (
                        <CornerDownLeft
                          className="size-3.5 shrink-0 text-muted-foreground/80"
                          aria-hidden="true"
                        />
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/30 px-4 py-2 text-[11px] text-muted-foreground">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-border bg-background px-1 py-0.5 font-mono text-[10px]">
                ↑↓
              </kbd>
              Navigate
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-border bg-background px-1 py-0.5 font-mono text-[10px]">
                ↵
              </kbd>
              Open
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            <span>Ctrl/Cmd+Click background</span>
            {removeOnAltClick ? <span>· Alt+Click open &amp; remove</span> : null}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Global keyboard-first Search Palette (`Cmd/Ctrl + J`) indexing saved Tabs,
 * Markdown Notes, Collections, and Spaces across the entire workspace.
 * Mounts a fresh session per open so search state resets cleanly on close.
 */
export function SearchDialog({ open, ...props }: SearchDialogProps) {
  if (!open) {
    return null;
  }

  return <SearchDialogSession {...props} />;
}
