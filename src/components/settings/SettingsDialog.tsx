import { Monitor, Moon, Sun } from "lucide-react";
import { useId, useMemo } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import type { CardDensity, OpenTabMode, ThemeMode, UserSettings } from "@/types/schema";

export interface SettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: UserSettings;
  onUpdateSettings: (patch: Partial<UserSettings>) => Promise<UserSettings>;
}

interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: React.ReactNode;
}

function SegmentedControl<T extends string>({
  ariaLabel,
  value,
  options,
  onChange,
}: {
  ariaLabel: string;
  value: T;
  options: readonly SegmentedOption<T>[];
  onChange: (nextValue: T) => void;
}) {
  return (
    <fieldset
      aria-label={ariaLabel}
      className="m-0 inline-flex shrink-0 items-center rounded-lg border-0 bg-muted p-0.5 text-muted-foreground"
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(option.value)}
            className={cn(
              "inline-flex h-7 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2.5 text-xs font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:ring-2 focus-visible:ring-ring",
              selected
                ? "bg-background text-foreground shadow-2xs"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {option.icon}
            <span>{option.label}</span>
          </button>
        );
      })}
    </fieldset>
  );
}

function SettingSwitchRow({
  id,
  label,
  description,
  checked,
  onCheckedChange,
}: {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5">
      <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer select-none">
        <span className="block text-sm font-medium text-foreground">{label}</span>
        <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
          {description}
        </span>
      </label>
      <div className="pt-0.5">
        <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} />
      </div>
    </div>
  );
}

const THEME_OPTIONS: readonly SegmentedOption<ThemeMode>[] = [
  { value: "light", label: "Light", icon: <Sun className="size-3.5" aria-hidden="true" /> },
  { value: "dark", label: "Dark", icon: <Moon className="size-3.5" aria-hidden="true" /> },
  { value: "system", label: "System", icon: <Monitor className="size-3.5" aria-hidden="true" /> },
];

const DENSITY_OPTIONS: readonly SegmentedOption<CardDensity>[] = [
  { value: "normal", label: "Normal" },
  { value: "compact", label: "Compact" },
];

const OPEN_MODE_OPTIONS: readonly SegmentedOption<OpenTabMode>[] = [
  { value: "newtab", label: "New tab" },
  { value: "replace", label: "Replace current" },
];

/**
 * Workspace preferences modal controlling appearance (theme & card density),
 * tab opening behavior, live-tab stashing options, and a keyboard shortcut reference.
 * Changes persist immediately to `chrome.storage.local` via `onUpdateSettings`.
 */
export function SettingsDialog({
  open,
  onOpenChange,
  settings,
  onUpdateSettings,
}: SettingsDialogProps) {
  const openGroupId = useId();
  const closeOnSaveId = useId();
  const showPinnedId = useId();
  const removeOnAltId = useId();

  const isMac = useMemo(
    () =>
      typeof navigator !== "undefined" &&
      /(Mac|iPhone|iPod|iPad)/i.test(navigator.platform || navigator.userAgent),
    [],
  );

  const modKey = isMac ? "⌘" : "Ctrl";
  const altKey = isMac ? "Option" : "Alt";

  const shortcuts = useMemo(
    () => [
      {
        keys: `${modKey} + J`,
        description: "Quick search across all spaces (while dashboard is focused)",
      },
      {
        keys: `${modKey} + Shift + P`,
        description: "Focus or open Open TabTab (suggested Chrome command)",
      },
      {
        keys: `${modKey} + Shift + O`,
        description: "Open Open TabTab in a new tab (suggested Chrome command)",
      },
      { keys: `${altKey} + ↑ / ↓`, description: "Switch active Space" },
      { keys: `${modKey} + Click`, description: "Open saved tab or collection in background" },
      {
        keys: `${altKey} + Click`,
        description: "Open & remove saved items, or keep live tabs open when stashing",
      },
    ],
    [altKey, modKey],
  );

  const applySetting = (patch: Partial<UserSettings>) => {
    void onUpdateSettings(patch).catch(() => undefined);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl gap-0 overflow-hidden p-0">
        <DialogHeader className="border-b border-border px-5 py-4 pr-12">
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription>
            Customize appearance, tab opening behavior, and stashing defaults.
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[76vh] divide-y divide-border overflow-y-auto px-5 py-2">
          <section className="py-3" aria-labelledby="settings-appearance-heading">
            <h3
              id="settings-appearance-heading"
              className="mb-1.5 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase"
            >
              Appearance
            </h3>

            <div className="divide-y divide-border/60">
              <div className="flex items-center justify-between gap-4 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-foreground">Theme</div>
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    Switch between Light, Dark, or your OS preference.
                  </div>
                </div>
                <SegmentedControl
                  ariaLabel="Theme"
                  value={settings.theme}
                  options={THEME_OPTIONS}
                  onChange={(theme) => applySetting({ theme })}
                />
              </div>

              <div className="flex items-center justify-between gap-4 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-foreground">Card density</div>
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    Normal two-line cards or compact single-line rows.
                  </div>
                </div>
                <SegmentedControl
                  ariaLabel="Card density"
                  value={settings.cardDensity}
                  options={DENSITY_OPTIONS}
                  onChange={(cardDensity) => applySetting({ cardDensity })}
                />
              </div>
            </div>
          </section>

          <section className="py-3" aria-labelledby="settings-tab-opening-heading">
            <h3
              id="settings-tab-opening-heading"
              className="mb-1.5 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase"
            >
              Tab Opening
            </h3>

            <div className="divide-y divide-border/60">
              <div className="flex items-center justify-between gap-4 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-foreground">Default open mode</div>
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    Open clicked tabs in a new tab or replace the current tab.
                  </div>
                </div>
                <SegmentedControl
                  ariaLabel="Default open mode"
                  value={settings.openTabMode}
                  options={OPEN_MODE_OPTIONS}
                  onChange={(openTabMode) => applySetting({ openTabMode })}
                />
              </div>

              <SettingSwitchRow
                id={openGroupId}
                label="Open collections as Chrome Tab Groups"
                description="Group restored tabs using the collection's name and color badge."
                checked={settings.openCollectionAsGroup}
                onCheckedChange={(openCollectionAsGroup) => applySetting({ openCollectionAsGroup })}
              />
            </div>
          </section>

          <section className="py-3" aria-labelledby="settings-stashing-heading">
            <h3
              id="settings-stashing-heading"
              className="mb-2 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase"
            >
              Stashing &amp; Live Tabs
            </h3>

            <div className="divide-y divide-border/60">
              <SettingSwitchRow
                id={closeOnSaveId}
                label="Close browser tabs after saving"
                description={`Automatically close unpinned tabs after stashing. Hold ${altKey} to keep tabs open for a single action.`}
                checked={settings.closeTabsOnSave}
                onCheckedChange={(closeTabsOnSave) => applySetting({ closeTabsOnSave })}
              />

              <SettingSwitchRow
                id={showPinnedId}
                label="Show pinned tabs in right sidebar"
                description="List pinned browser tabs in the current-window Session sidebar."
                checked={settings.showPinnedTabs}
                onCheckedChange={(showPinnedTabs) => applySetting({ showPinnedTabs })}
              />

              <SettingSwitchRow
                id={removeOnAltId}
                label={`${altKey} + Click removes saved tabs & collections`}
                description="Open in the background and remove the saved tab (or a collection's tabs while preserving notes)."
                checked={settings.removeOnAltClick}
                onCheckedChange={(removeOnAltClick) => applySetting({ removeOnAltClick })}
              />
            </div>
          </section>

          <section className="py-3" aria-labelledby="settings-shortcuts-heading">
            <h3
              id="settings-shortcuts-heading"
              className="mb-2.5 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase"
            >
              Shortcuts &amp; Modifiers
            </h3>

            <dl className="divide-y divide-border/50 rounded-lg border border-border/80 bg-muted/25">
              {shortcuts.map((shortcut) => (
                <div
                  key={shortcut.keys}
                  className="flex items-center justify-between gap-4 px-3 py-2 text-xs"
                >
                  <dt className="text-muted-foreground">{shortcut.description}</dt>
                  <dd className="shrink-0">
                    <kbd className="inline-flex items-center rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[11px] font-medium text-foreground shadow-2xs">
                      {shortcut.keys}
                    </kbd>
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
