import { useDraggable } from "@dnd-kit/core";
import {
  ArrowDownToLine,
  ArrowDownUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  MoreVertical,
  Pin,
  Save,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ChromeColorPicker } from "@/components/workspace/ChromeColorPicker";
import { TabFavicon } from "@/components/workspace/TabFavicon";
import { type LiveTabDragData, toLiveTabDndId } from "@/lib/dnd";
import { cn } from "@/lib/utils";
import {
  CHROME_GROUP_COLOR_STYLES,
  type LiveTab,
  type LiveTabGroup,
  buildSessionEntries,
  stashChromeTabGroup,
  stashTabsAsCollection,
} from "@/services/tab-groups";
import type { ChromeGroupColor, SessionTabSort } from "@/types/schema";

const CHROME_GROUP_BORDER_CLASSES: Record<ChromeGroupColor, string> = {
  grey: "border-zinc-400/90 dark:border-zinc-500/80",
  blue: "border-blue-500/90 dark:border-blue-400/80",
  red: "border-red-500/90 dark:border-red-400/80",
  yellow: "border-amber-500/90 dark:border-amber-400/80",
  green: "border-emerald-500/90 dark:border-emerald-400/80",
  pink: "border-pink-500/90 dark:border-pink-400/80",
  purple: "border-purple-500/90 dark:border-purple-400/80",
  cyan: "border-cyan-500/90 dark:border-cyan-400/80",
  orange: "border-orange-500/90 dark:border-orange-400/80",
};

export interface SessionSidebarProps {
  activeSpaceId: string | null;
  tabs: readonly LiveTab[];
  groupsById: Record<number, LiveTabGroup>;
  collapsed: boolean;
  sortOrder: SessionTabSort;
  closeTabsOnSave: boolean;
  onToggleCollapsed: () => void;
  onToggleSortOrder: () => void;
  onFocusTab: (tabId: number) => Promise<void>;
  onCloseTabs: (tabIds: readonly number[]) => Promise<number[]>;
  onToggleGroupCollapsed: (groupId: number, collapsed: boolean) => Promise<void>;
  onUpdateGroupColor: (groupId: number, color: ChromeGroupColor) => Promise<void>;
  onDropGroup: (tabs: readonly LiveTab[]) => Promise<number[]>;
  onRefreshLiveTabs: () => Promise<void>;
}

/**
 * Floating drag preview surface for live browser tabs dragged from the right
 * session sidebar into workspace collections.
 */
export function LiveTabSurface({
  tab,
  keepOpenHint = false,
  className,
}: {
  tab: LiveTab;
  keepOpenHint?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex w-64 items-center gap-2.5 rounded-lg border border-border bg-card px-2.5 py-2 text-card-foreground shadow-lg",
        className,
      )}
    >
      <TabFavicon src={tab.favIconUrl} size="sm" />
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 text-xs leading-snug font-medium text-foreground/90">
          {tab.title}
        </p>
        {keepOpenHint ? (
          <span className="mt-0.5 inline-block text-[10px] font-medium text-blue-600 dark:text-blue-400">
            Keep tab open (Alt)
          </span>
        ) : null}
      </div>
    </div>
  );
}

interface LiveTabRowProps {
  tab: LiveTab;
  inGroup?: boolean;
  onFocusTab: (tabId: number) => Promise<void>;
  onCloseTab: (tabId: number) => Promise<number[]>;
}

function LiveTabRow({ tab, inGroup = false, onFocusTab, onCloseTab }: LiveTabRowProps) {
  const dragData: LiveTabDragData = {
    type: "live",
    tab,
  };

  const { attributes, listeners, setNodeRef, setActivatorNodeRef, isDragging } = useDraggable({
    id: toLiveTabDndId(tab.tabId),
    data: dragData,
  });

  const handleClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (isDragging) {
      return;
    }
    if (event.ctrlKey || event.metaKey || event.shiftKey) {
      event.preventDefault();
      void onFocusTab(tab.tabId);
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      void onFocusTab(tab.tabId);
    }
  };

  return (
    <div
      ref={setNodeRef}
      className={cn(
        "group/live relative flex items-center rounded-lg border border-transparent transition-colors hover:border-border/70 hover:bg-accent/55",
        inGroup ? "bg-background/60" : "bg-card/50",
        isDragging && "opacity-35",
      )}
    >
      {tab.pinned ? (
        <span
          title="Pinned tab"
          aria-label="Pinned tab"
          className="pointer-events-none absolute top-0.5 left-0.5 z-10 flex size-4 items-center justify-center rounded-full bg-background text-blue-600 shadow-2xs ring-1 ring-border/80 dark:text-blue-400"
        >
          <Pin className="size-2.5" aria-hidden="true" />
        </span>
      ) : null}

      <button
        ref={setActivatorNodeRef}
        type="button"
        {...attributes}
        {...listeners}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
        title={`${tab.title}\n${tab.url}\nDrag to a collection to save · Ctrl/Cmd/Shift+Click or Enter to switch tab`}
        className={cn(
          "flex min-h-[2.75rem] w-full min-w-0 cursor-grab items-center gap-2.5 rounded-lg px-2 py-1.5 text-left outline-none active:cursor-grabbing focus-visible:ring-2 focus-visible:ring-ring select-none",
          !tab.pinned && "pr-7",
        )}
      >
        <TabFavicon src={tab.favIconUrl} size="sm" />
        <span className="line-clamp-2 min-w-0 flex-1 text-xs leading-snug font-medium text-foreground/90">
          {tab.title}
        </span>
      </button>

      {!tab.pinned ? (
        <button
          type="button"
          data-no-dnd="true"
          aria-label={`Close tab ${tab.title}`}
          title="Close tab"
          onClick={(event) => {
            event.stopPropagation();
            void onCloseTab(tab.tabId);
          }}
          className="absolute top-1/2 right-1 inline-flex size-5.5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-muted-foreground opacity-0 transition-all group-hover/live:opacity-100 hover:bg-muted hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring outline-none"
        >
          <X className="size-3.5" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

interface LiveTabGroupCardProps {
  group: LiveTabGroup;
  tabs: readonly LiveTab[];
  activeSpaceId: string | null;
  closeTabsOnSave: boolean;
  onToggleCollapsed: (groupId: number, collapsed: boolean) => Promise<void>;
  onUpdateColor: (groupId: number, color: ChromeGroupColor) => Promise<void>;
  onDropGroup: (tabs: readonly LiveTab[]) => Promise<number[]>;
  onFocusTab: (tabId: number) => Promise<void>;
  onCloseTab: (tabId: number) => Promise<number[]>;
  onRefreshLiveTabs: () => Promise<void>;
}

function LiveTabGroupCard({
  group,
  tabs,
  activeSpaceId,
  closeTabsOnSave,
  onToggleCollapsed,
  onUpdateColor,
  onDropGroup,
  onFocusTab,
  onCloseTab,
  onRefreshLiveTabs,
}: LiveTabGroupCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const colorStyle = CHROME_GROUP_COLOR_STYLES[group.color];
  const borderClass = CHROME_GROUP_BORDER_CLASSES[group.color];
  const displayTitle = group.title.trim() || "Untitled Group";

  const handleSaveGroup = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (!activeSpaceId || saving || tabs.length === 0) {
      return;
    }

    setSaving(true);
    void stashChromeTabGroup({
      spaceId: activeSpaceId,
      group,
      tabs,
      closeTabs: closeTabsOnSave,
      keepOpen: event.altKey,
      prepend: true,
    })
      .then((result) => {
        if (result) {
          return onRefreshLiveTabs();
        }
        return undefined;
      })
      .finally(() => {
        setSaving(false);
      });
  };

  return (
    <div className={cn("rounded-xl border-2 bg-card/85 p-1.5 shadow-2xs", borderClass)}>
      <div className="flex items-center gap-1 px-0.5 py-0.5">
        <button
          type="button"
          data-no-dnd="true"
          onClick={() => void onToggleCollapsed(group.groupId, !group.collapsed)}
          aria-expanded={!group.collapsed}
          title={group.collapsed ? `Expand ${displayTitle}` : `Collapse ${displayTitle}`}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-1 py-1 text-left transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring outline-none"
        >
          <span
            className={cn(
              "flex size-5 shrink-0 items-center justify-center rounded-full text-white shadow-2xs",
              colorStyle.dotClass,
            )}
          >
            {group.collapsed ? (
              <ChevronRight className="size-3" strokeWidth={2.5} aria-hidden="true" />
            ) : (
              <ChevronDown className="size-3" strokeWidth={2.5} aria-hidden="true" />
            )}
          </span>
          <span className="truncate text-xs font-semibold text-foreground">{displayTitle}</span>
        </button>

        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          data-no-dnd="true"
          disabled={!activeSpaceId || saving || tabs.length === 0}
          onClick={handleSaveGroup}
          aria-label={`Save Chrome tab group ${displayTitle}`}
          title="Save group as collection (Hold Alt to keep tabs open)"
          className="text-muted-foreground hover:text-foreground"
        >
          <ArrowDownToLine className="size-3.5" aria-hidden="true" />
        </Button>

        <div data-no-dnd="true">
          <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
            <DropdownMenuTrigger
              aria-label={`Group options for ${displayTitle}`}
              className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring outline-none"
            >
              <MoreVertical className="size-3.5" aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuGroup>
                <DropdownMenuLabel>Group color</DropdownMenuLabel>
                <ChromeColorPicker
                  value={group.color}
                  onSelect={(color) => {
                    void onUpdateColor(group.groupId, color);
                    setMenuOpen(false);
                  }}
                />
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                onClick={() => {
                  void onDropGroup(tabs);
                  setMenuOpen(false);
                }}
              >
                <Trash2 aria-hidden="true" />
                Drop group
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {!group.collapsed ? (
        <div className="mt-1 space-y-1">
          {tabs.map((tab) => (
            <LiveTabRow
              key={tab.tabId}
              tab={tab}
              inGroup
              onFocusTab={onFocusTab}
              onCloseTab={onCloseTab}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Right live-session sidebar mirroring the current browser window's open tabs
 * and Chrome Tab Groups.
 *
 * Interaction contract:
 * - Individual live tabs (both ungrouped and inside Chrome Tab Groups) are
 *   draggable (`live:<tabId>`) into any workspace Collection; whole Tab Group
 *   cards are intentionally non-draggable and stashed via their `↓` Save button
 *   to preserve native `{ title, color }` metadata cleanly.
 * - Holding `Alt` on `Save All` or a group's `↓` button overrides `closeTabsOnSave`
 *   to keep live tabs open.
 */
export function SessionSidebar({
  activeSpaceId,
  tabs,
  groupsById,
  collapsed,
  sortOrder,
  closeTabsOnSave,
  onToggleCollapsed,
  onToggleSortOrder,
  onFocusTab,
  onCloseTabs,
  onToggleGroupCollapsed,
  onUpdateGroupColor,
  onDropGroup,
  onRefreshLiveTabs,
}: SessionSidebarProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [savingAll, setSavingAll] = useState(false);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredTabs = useMemo(() => {
    if (!normalizedQuery) {
      return tabs;
    }
    return tabs.filter(
      (tab) =>
        tab.title.toLowerCase().includes(normalizedQuery) ||
        tab.url.toLowerCase().includes(normalizedQuery),
    );
  }, [normalizedQuery, tabs]);

  const entries = useMemo(
    () => buildSessionEntries(tabs, groupsById, sortOrder),
    [tabs, groupsById, sortOrder],
  );

  const handleSaveAll = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (!activeSpaceId || savingAll || filteredTabs.length === 0) {
      return;
    }

    setSavingAll(true);
    void stashTabsAsCollection({
      spaceId: activeSpaceId,
      tabs: filteredTabs,
      closeTabs: closeTabsOnSave,
      keepOpen: event.altKey,
      prepend: true,
    })
      .then((result) => {
        if (result) {
          return onRefreshLiveTabs();
        }
        return undefined;
      })
      .finally(() => {
        setSavingAll(false);
      });
  };

  const handleCloseSingleTab = (tabId: number) => onCloseTabs([tabId]);

  return (
    <aside
      aria-label="Open tabs sidebar"
      className={cn(
        "relative flex h-full shrink-0 flex-col border-l border-border bg-background/70 transition-[width] duration-150",
        collapsed ? "w-8" : "w-72",
      )}
    >
      <button
        type="button"
        data-no-dnd="true"
        onClick={onToggleCollapsed}
        aria-label={collapsed ? "Expand live tabs sidebar" : "Collapse live tabs sidebar"}
        title={collapsed ? "Expand live tabs" : "Collapse live tabs"}
        className="absolute top-3.5 -left-3.5 z-30 flex size-7 cursor-pointer items-center justify-center rounded-full border border-border bg-background text-muted-foreground shadow-xs transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring outline-none"
      >
        {collapsed ? (
          <ChevronLeft className="size-4" aria-hidden="true" />
        ) : (
          <ChevronRight className="size-4" aria-hidden="true" />
        )}
      </button>

      {collapsed ? (
        <div className="flex flex-1 flex-col items-center pt-14">
          <span
            className="select-none text-[11px] font-medium text-muted-foreground tabular-nums"
            title={`${tabs.length} open tabs`}
          >
            {tabs.length}
          </span>
        </div>
      ) : (
        <>
          <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border/80 pr-3 pl-5">
            <h2 className="text-sm font-semibold tracking-tight text-foreground">
              Tabs <span className="font-normal text-muted-foreground">({tabs.length})</span>
            </h2>

            <div className="flex items-center gap-1" data-no-dnd="true">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={onToggleSortOrder}
                aria-label={`Sort live tabs (${sortOrder === "asc" ? "oldest first" : "newest first"})`}
                title={
                  sortOrder === "asc"
                    ? "Order: left-to-right (click to reverse)"
                    : "Order: right-to-left (click to reverse)"
                }
                className={cn(
                  "text-muted-foreground hover:text-foreground",
                  sortOrder === "desc" && "bg-accent text-foreground",
                )}
              >
                <ArrowDownUp className="size-3.5" aria-hidden="true" />
              </Button>

              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                disabled={!activeSpaceId || savingAll || filteredTabs.length === 0}
                onClick={handleSaveAll}
                aria-label="Save all visible tabs as collection"
                title="Save all visible tabs as collection (Hold Alt to keep tabs open)"
              >
                <Save className="size-3.5" aria-hidden="true" />
              </Button>
            </div>
          </div>

          <div className="shrink-0 px-3 pt-2.5 pb-2" data-no-dnd="true">
            <div className="relative flex items-center">
              <Search
                className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground/80"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Filter open tabs"
                data-no-dnd="true"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search"
                className="h-8 w-full rounded-full border border-border/75 bg-muted/55 pr-7 pl-8 text-xs text-foreground outline-none transition-colors placeholder:text-muted-foreground/75 focus-visible:border-ring focus-visible:bg-background focus-visible:ring-2 focus-visible:ring-ring/35"
              />
              {searchQuery ? (
                <button
                  type="button"
                  aria-label="Clear tab filter"
                  onClick={() => setSearchQuery("")}
                  className="absolute right-2 inline-flex size-4.5 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground outline-none"
                >
                  <X className="size-3" aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-3 pb-4">
            {tabs.length === 0 ? (
              <div className="flex h-36 flex-col items-center justify-center rounded-xl border border-dashed border-border/70 px-4 text-center text-xs text-muted-foreground">
                <p>No other open tabs in this window.</p>
                <p className="mt-1 text-[11px] text-muted-foreground/75">
                  Open tabs appear here ready to drag or stash.
                </p>
              </div>
            ) : normalizedQuery ? (
              filteredTabs.length > 0 ? (
                <div className="space-y-1.5">
                  {filteredTabs.map((tab) => (
                    <LiveTabRow
                      key={tab.tabId}
                      tab={tab}
                      onFocusTab={onFocusTab}
                      onCloseTab={handleCloseSingleTab}
                    />
                  ))}
                </div>
              ) : (
                <div className="flex h-28 items-center justify-center text-center text-xs text-muted-foreground">
                  No open tabs match &ldquo;{searchQuery.trim()}&rdquo;.
                </div>
              )
            ) : (
              <div className="space-y-2">
                {entries.map((entry) =>
                  entry.type === "group" ? (
                    <LiveTabGroupCard
                      key={`group-${entry.group.groupId}`}
                      group={entry.group}
                      tabs={entry.tabs}
                      activeSpaceId={activeSpaceId}
                      closeTabsOnSave={closeTabsOnSave}
                      onToggleCollapsed={onToggleGroupCollapsed}
                      onUpdateColor={onUpdateGroupColor}
                      onDropGroup={onDropGroup}
                      onFocusTab={onFocusTab}
                      onCloseTab={handleCloseSingleTab}
                      onRefreshLiveTabs={onRefreshLiveTabs}
                    />
                  ) : (
                    <LiveTabRow
                      key={entry.tab.tabId}
                      tab={entry.tab}
                      onFocusTab={onFocusTab}
                      onCloseTab={handleCloseSingleTab}
                    />
                  ),
                )}
              </div>
            )}
          </div>
        </>
      )}
    </aside>
  );
}
