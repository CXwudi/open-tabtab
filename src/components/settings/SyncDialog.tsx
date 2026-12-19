import {
  AlertCircle,
  CheckCircle2,
  Cloud,
  CloudDownload,
  CloudUpload,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileJson,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { GistSyncError, autoSyncWithGist, pullFromGist, pushToGist } from "@/services/gist-sync";
import {
  type ImportMode,
  JsonTransferError,
  exportWorkspaceJson,
  parseWorkspaceImport,
} from "@/services/json-transfer";
import type { OpenTabTabExportV1, SyncSettings } from "@/types/schema";

export interface SyncDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  syncSettings: SyncSettings;
  onUpdateSyncSettings: (patch: Partial<SyncSettings>) => Promise<SyncSettings>;
  onImportWorkspace: (rawJson: string, mode: ImportMode) => Promise<OpenTabTabExportV1>;
}

type SyncBusyAction = "sync" | "push" | "pull" | "token" | null;

interface SyncFeedback {
  tone: "success" | "info" | "error";
  message: string;
}

const MAX_IMPORT_FILE_BYTES = 20 * 1024 * 1024;

interface PendingGistConflict {
  direction: "push" | "pull";
  gistId: string;
  token: string;
  localUpdatedAt: number;
  remoteUpdatedAt: number;
}

interface WorkspaceCounts {
  spaces: number;
  collections: number;
  items: number;
}

interface PendingReplaceImport {
  rawText: string;
  fileName: string;
  counts: WorkspaceCounts;
}

function countWorkspaceEntities(workspace: OpenTabTabExportV1): WorkspaceCounts {
  let collections = 0;
  let items = 0;
  for (const space of workspace.spaces) {
    collections += space.collections.length;
    for (const collection of space.collections) {
      items += collection.items.length;
    }
  }
  return {
    spaces: workspace.spaces.length,
    collections,
    items,
  };
}

function formatCountsSummary(counts: WorkspaceCounts): string {
  const spaceLabel = `${counts.spaces} ${counts.spaces === 1 ? "space" : "spaces"}`;
  const collectionLabel = `${counts.collections} ${counts.collections === 1 ? "collection" : "collections"}`;
  const itemLabel = `${counts.items} ${counts.items === 1 ? "item" : "items"}`;
  return `${spaceLabel}, ${collectionLabel}, ${itemLabel}`;
}

function formatExactTimestamp(timestamp: number): string {
  if (timestamp <= 0 || !Number.isFinite(timestamp)) {
    return "never modified";
  }
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) {
    return "unknown date";
  }
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function formatLastSynced(timestamp: number | null): string {
  if (timestamp === null || timestamp <= 0) {
    return "Never";
  }

  const diffMs = Math.max(0, Date.now() - timestamp);
  const diffSeconds = Math.floor(diffMs / 1000);
  if (diffSeconds < 45) {
    return "Just now";
  }
  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) {
    return `${diffMinutes} min ago`;
  }
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) {
    return `${diffHours} hr ago`;
  }
  return formatExactTimestamp(timestamp);
}

function formatSafeErrorMessage(error: unknown, token: string): string {
  const raw =
    error instanceof GistSyncError || error instanceof JsonTransferError || error instanceof Error
      ? error.message
      : "An unexpected error occurred.";
  const trimmedToken = token.trim();
  if (trimmedToken && raw.includes(trimmedToken)) {
    return raw.replaceAll(trimmedToken, "[redacted]");
  }
  return raw;
}

function FeedbackBanner({ feedback }: { feedback: SyncFeedback }) {
  return (
    <div
      role={feedback.tone === "error" ? "alert" : "status"}
      className={cn(
        "flex items-start gap-2 rounded-lg border px-3 py-2 text-xs leading-relaxed",
        feedback.tone === "error" &&
          "border-destructive/35 bg-destructive/10 text-destructive dark:border-destructive/45 dark:bg-destructive/15",
        feedback.tone === "success" &&
          "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:border-emerald-400/35 dark:bg-emerald-500/15 dark:text-emerald-200",
        feedback.tone === "info" && "border-border bg-muted/50 text-foreground/90 dark:bg-muted/40",
      )}
    >
      {feedback.tone === "error" ? (
        <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      ) : (
        <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      )}
      <span className="min-w-0 flex-1 break-words">{feedback.message}</span>
    </div>
  );
}

function SyncDialogSession({
  onOpenChange,
  syncSettings,
  onUpdateSyncSettings,
  onImportWorkspace,
}: Omit<SyncDialogProps, "open">) {
  const tokenInputId = useId();
  const autoSyncId = useId();

  const [activeTab, setActiveTab] = useState<"gist" | "json">("gist");
  const [tokenDraft, setTokenDraft] = useState(syncSettings.githubToken);
  const [showToken, setShowToken] = useState(false);
  const [busyAction, setBusyAction] = useState<SyncBusyAction>(null);
  const [gistFeedback, setGistFeedback] = useState<SyncFeedback | null>(null);
  const [pendingConflict, setPendingConflict] = useState<PendingGistConflict | null>(null);

  const [importMode, setImportMode] = useState<ImportMode>("merge");
  const [jsonBusy, setJsonBusy] = useState(false);
  const [jsonFeedback, setJsonFeedback] = useState<SyncFeedback | null>(null);
  const [pendingReplace, setPendingReplace] = useState<PendingReplaceImport | null>(null);

  const gistBusyRef = useRef(false);
  const jsonBusyRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const savedToken = syncSettings.githubToken.trim();
  const hasSavedToken = savedToken.length > 0;
  const trimmedDraft = tokenDraft.trim();
  const canSaveToken = trimmedDraft.length > 0 && trimmedDraft !== savedToken;
  const isAnyBusy = busyAction !== null || jsonBusy;

  const runGuardedGistAction = async (
    action: Exclude<SyncBusyAction, null>,
    task: () => Promise<void>,
  ) => {
    if (gistBusyRef.current || jsonBusyRef.current) {
      return;
    }
    gistBusyRef.current = true;
    setBusyAction(action);
    try {
      await task();
    } finally {
      gistBusyRef.current = false;
      setBusyAction(null);
    }
  };

  const handleSaveToken = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSaveToken) {
      return;
    }

    void runGuardedGistAction("token", async () => {
      try {
        await onUpdateSyncSettings({ githubToken: trimmedDraft });
        setTokenDraft(trimmedDraft);
        setShowToken(false);
        setGistFeedback({
          tone: "success",
          message: "GitHub token saved locally. Click Sync now or enable Auto-sync.",
        });
      } catch (error) {
        setGistFeedback({
          tone: "error",
          message: formatSafeErrorMessage(error, trimmedDraft),
        });
      }
    });
  };

  const handleClearToken = () => {
    void runGuardedGistAction("token", async () => {
      try {
        await onUpdateSyncSettings({
          githubToken: "",
          autoSync: false,
          pendingSync: false,
        });
        setTokenDraft("");
        setShowToken(false);
        setGistFeedback({
          tone: "info",
          message: "GitHub token cleared and Auto-sync disabled.",
        });
      } catch (error) {
        setGistFeedback({
          tone: "error",
          message: formatSafeErrorMessage(error, savedToken),
        });
      }
    });
  };

  const handleToggleAutoSync = (checked: boolean) => {
    if (!hasSavedToken) {
      return;
    }
    setGistFeedback(null);
    void onUpdateSyncSettings({ autoSync: checked }).catch((error) => {
      setGistFeedback({
        tone: "error",
        message: formatSafeErrorMessage(error, savedToken),
      });
    });
  };

  const handleSyncNow = () => {
    void runGuardedGistAction("sync", async () => {
      setGistFeedback(null);
      try {
        const result = await autoSyncWithGist();
        switch (result.action) {
          case "pulled":
            setGistFeedback({
              tone: "success",
              message: "Pulled newer workspace from your secret GitHub Gist.",
            });
            break;
          case "pushed":
            setGistFeedback({
              tone: "success",
              message: "Pushed local changes to your secret GitHub Gist.",
            });
            break;
          case "created":
            setGistFeedback({
              tone: "success",
              message: "Created a secret GitHub Gist and uploaded your workspace.",
            });
            break;
          case "noop":
            setGistFeedback({
              tone: "info",
              message:
                result.reason === "fresh-local"
                  ? "Local workspace is untouched; skipped upload to protect remote data."
                  : "Already up to date with GitHub Gist.",
            });
            break;
        }
      } catch (error) {
        setGistFeedback({
          tone: "error",
          message: formatSafeErrorMessage(error, savedToken),
        });
      }
    });
  };

  const handlePush = (confirmedConflict?: PendingGistConflict) => {
    const tokenAtStart = savedToken;
    void runGuardedGistAction("push", async () => {
      setGistFeedback(null);
      try {
        const result = await pushToGist(
          confirmedConflict
            ? {
                force: true,
                expectedToken: confirmedConflict.token,
                expectedGistId: confirmedConflict.gistId,
                expectedLocalUpdatedAt: confirmedConflict.localUpdatedAt,
                expectedRemoteUpdatedAt: confirmedConflict.remoteUpdatedAt,
              }
            : { force: false },
        );
        if (result.action === "needs-confirm") {
          setPendingConflict({
            direction: "push",
            gistId: result.gistId,
            token: tokenAtStart,
            localUpdatedAt: result.localUpdatedAt,
            remoteUpdatedAt: result.remoteUpdatedAt,
          });
          return;
        }
        setGistFeedback({
          tone: "success",
          message:
            result.action === "created"
              ? "Created a secret GitHub Gist and pushed your workspace."
              : "Workspace pushed to your secret GitHub Gist.",
        });
      } catch (error) {
        setGistFeedback({
          tone: "error",
          message: formatSafeErrorMessage(error, tokenAtStart),
        });
      }
    });
  };

  const handlePull = (confirmedConflict?: PendingGistConflict) => {
    const tokenAtStart = savedToken;
    void runGuardedGistAction("pull", async () => {
      setGistFeedback(null);
      try {
        const result = await pullFromGist(
          confirmedConflict
            ? {
                force: true,
                expectedToken: confirmedConflict.token,
                expectedGistId: confirmedConflict.gistId,
                expectedLocalUpdatedAt: confirmedConflict.localUpdatedAt,
                expectedRemoteUpdatedAt: confirmedConflict.remoteUpdatedAt,
              }
            : { force: false },
        );
        if (result.action === "needs-confirm") {
          setPendingConflict({
            direction: "pull",
            gistId: result.gistId,
            token: tokenAtStart,
            localUpdatedAt: result.localUpdatedAt,
            remoteUpdatedAt: result.remoteUpdatedAt,
          });
          return;
        }
        setGistFeedback({
          tone: "success",
          message: "Workspace pulled from your secret GitHub Gist.",
        });
      } catch (error) {
        setGistFeedback({
          tone: "error",
          message: formatSafeErrorMessage(error, tokenAtStart),
        });
      }
    });
  };

  const handleConfirmConflict = () => {
    const conflict = pendingConflict;
    setPendingConflict(null);
    if (!conflict) {
      return;
    }
    if (conflict.direction === "push") {
      handlePush(conflict);
    } else {
      handlePull(conflict);
    }
  };

  const handleExportJson = () => {
    if (jsonBusyRef.current || gistBusyRef.current) {
      return;
    }
    jsonBusyRef.current = true;
    setJsonBusy(true);
    setJsonFeedback(null);

    void exportWorkspaceJson()
      .then(({ filename, content }) => {
        const blob = new Blob([content], { type: "application/json" });
        const objectUrl = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = objectUrl;
        anchor.download = filename;
        anchor.style.display = "none";
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);

        setJsonFeedback({
          tone: "success",
          message: `Exported backup to ${filename}.`,
        });
      })
      .catch((error) => {
        setJsonFeedback({
          tone: "error",
          message: formatSafeErrorMessage(error, ""),
        });
      })
      .finally(() => {
        jsonBusyRef.current = false;
        setJsonBusy(false);
      });
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Reset input value immediately so selecting the same file again always triggers onChange.
    event.target.value = "";
    if (!file || jsonBusyRef.current || gistBusyRef.current) {
      return;
    }

    if (file.size > MAX_IMPORT_FILE_BYTES) {
      setJsonFeedback({
        tone: "error",
        message: "Backup file is too large (maximum 20 MB).",
      });
      return;
    }

    jsonBusyRef.current = true;
    setJsonBusy(true);
    setJsonFeedback(null);

    void file
      .text()
      .then(async (rawText) => {
        // Validate JSON syntax and v1 schema before confirming or mutating local storage.
        const parsed = parseWorkspaceImport(rawText);
        const counts = countWorkspaceEntities(parsed);

        if (importMode === "replace") {
          setPendingReplace({
            rawText,
            fileName: file.name,
            counts,
          });
          return;
        }

        await onImportWorkspace(rawText, "merge");
        setJsonFeedback({
          tone: "success",
          message: `Merged ${formatCountsSummary(counts)} from ${file.name}.`,
        });
      })
      .catch((error) => {
        setJsonFeedback({
          tone: "error",
          message: formatSafeErrorMessage(error, ""),
        });
      })
      .finally(() => {
        jsonBusyRef.current = false;
        setJsonBusy(false);
      });
  };

  const handleConfirmReplaceImport = async () => {
    const pending = pendingReplace;
    if (!pending || jsonBusyRef.current || gistBusyRef.current) {
      return;
    }
    jsonBusyRef.current = true;
    setJsonBusy(true);
    setJsonFeedback(null);
    try {
      await onImportWorkspace(pending.rawText, "replace");
      setJsonFeedback({
        tone: "success",
        message: `Replaced workspace with ${formatCountsSummary(pending.counts)} from ${pending.fileName}.`,
      });
    } catch (error) {
      setJsonFeedback({
        tone: "error",
        message: formatSafeErrorMessage(error, ""),
      });
    } finally {
      setPendingReplace(null);
      jsonBusyRef.current = false;
      setJsonBusy(false);
    }
  };

  const gistUrl = syncSettings.gistId
    ? `https://gist.github.com/${encodeURIComponent(syncSettings.gistId)}`
    : null;

  return (
    <>
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent className="max-w-lg gap-0 overflow-hidden p-0">
          <DialogHeader className="border-b border-border px-5 py-4 pr-12">
            <DialogTitle>Sync &amp; Backup</DialogTitle>
            <DialogDescription>
              Sync across devices with a secret GitHub Gist or export portable JSON backups.
            </DialogDescription>
          </DialogHeader>

          <Tabs
            value={activeTab}
            onValueChange={(nextValue) => {
              if (nextValue === "gist" || nextValue === "json") {
                setActiveTab(nextValue);
              }
            }}
            className="flex flex-col"
          >
            <div className="border-b border-border/80 bg-muted/20 px-5 py-2.5">
              <TabsList className="grid w-full grid-cols-2">
                <TabsTrigger value="gist">
                  <Cloud className="size-3.5" aria-hidden="true" />
                  GitHub Gist
                </TabsTrigger>
                <TabsTrigger value="json">
                  <FileJson className="size-3.5" aria-hidden="true" />
                  JSON Backup
                </TabsTrigger>
              </TabsList>
            </div>

            <div className="max-h-[68vh] overflow-y-auto px-5 py-4">
              <TabsContent value="gist" className="space-y-4">
                <form onSubmit={handleSaveToken} className="space-y-2">
                  <label
                    htmlFor={tokenInputId}
                    className="block text-xs font-medium text-foreground"
                  >
                    GitHub Personal Access Token
                  </label>

                  <div className="flex items-center gap-2">
                    <div className="relative min-w-0 flex-1">
                      <Input
                        id={tokenInputId}
                        type={showToken ? "text" : "password"}
                        value={tokenDraft}
                        onChange={(event) => setTokenDraft(event.target.value)}
                        placeholder="ghp_... or github_pat_..."
                        autoComplete="off"
                        spellCheck={false}
                        className="pr-9 font-mono text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => setShowToken((prev) => !prev)}
                        aria-label={showToken ? "Hide token" : "Show token"}
                        title={showToken ? "Hide token" : "Show token"}
                        className="absolute top-1/2 right-1.5 inline-flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {showToken ? (
                          <EyeOff className="size-3.5" aria-hidden="true" />
                        ) : (
                          <Eye className="size-3.5" aria-hidden="true" />
                        )}
                      </button>
                    </div>

                    <Button type="submit" size="sm" disabled={!canSaveToken || isAnyBusy}>
                      Save
                    </Button>

                    {hasSavedToken ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isAnyBusy}
                        onClick={handleClearToken}
                        title="Remove saved token"
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                        Clear
                      </Button>
                    ) : null}
                  </div>

                  <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-muted-foreground">
                    <ShieldCheck
                      className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/80"
                      aria-hidden="true"
                    />
                    <span>
                      Stored locally in{" "}
                      <code className="font-mono text-[10px]">chrome.storage.local</code> and never
                      synced. Requires a classic PAT with{" "}
                      <code className="font-mono text-[10px]">gist</code> scope or a fine-grained
                      token with Gists read/write permission.
                    </span>
                  </p>
                </form>

                <div className="space-y-2.5 rounded-lg border border-border/85 bg-muted/25 p-3.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-muted-foreground">Sync status</span>
                    {syncSettings.lastSyncError ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-destructive/15 px-2 py-0.5 text-[11px] font-medium text-destructive">
                        <span className="size-1.5 rounded-full bg-destructive" aria-hidden="true" />
                        Sync error
                      </span>
                    ) : syncSettings.pendingSync ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-300">
                        <span className="size-1.5 rounded-full bg-amber-500" aria-hidden="true" />
                        Pending sync
                      </span>
                    ) : syncSettings.lastSyncedAt ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                        <span className="size-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                        Synced
                      </span>
                    ) : (
                      <span className="text-[11px] text-muted-foreground">Not synced yet</span>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <span className="text-muted-foreground">Secret Gist</span>
                    {gistUrl && syncSettings.gistId ? (
                      <a
                        href={gistUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex max-w-56 items-center gap-1 truncate font-mono text-[11px] text-foreground underline decoration-border underline-offset-2 transition-colors hover:decoration-foreground"
                      >
                        <span className="truncate">{syncSettings.gistId}</span>
                        <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
                      </a>
                    ) : (
                      <span className="text-muted-foreground/80">
                        Created automatically on first sync
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <span className="text-muted-foreground">Last synced</span>
                    <span
                      title={
                        syncSettings.lastSyncedAt
                          ? formatExactTimestamp(syncSettings.lastSyncedAt)
                          : undefined
                      }
                      className="font-medium text-foreground"
                    >
                      {formatLastSynced(syncSettings.lastSyncedAt)}
                    </span>
                  </div>
                </div>

                {syncSettings.lastSyncError ? (
                  <FeedbackBanner
                    feedback={{
                      tone: "error",
                      message: formatSafeErrorMessage(
                        new Error(syncSettings.lastSyncError),
                        savedToken,
                      ),
                    }}
                  />
                ) : null}

                {gistFeedback &&
                !(
                  gistFeedback.tone === "error" &&
                  gistFeedback.message === syncSettings.lastSyncError
                ) ? (
                  <FeedbackBanner feedback={gistFeedback} />
                ) : null}

                <div className="flex items-start justify-between gap-4 rounded-lg border border-border/80 px-3.5 py-3">
                  <label
                    htmlFor={autoSyncId}
                    className={cn(
                      "min-w-0 flex-1 select-none",
                      hasSavedToken ? "cursor-pointer" : "cursor-not-allowed opacity-70",
                    )}
                  >
                    <span className="block text-sm font-medium text-foreground">Auto-sync</span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {hasSavedToken
                        ? "Syncs automatically on dashboard open and 5 seconds after edits."
                        : "Save a GitHub token above to enable automatic sync."}
                    </span>
                  </label>
                  <div className="pt-0.5">
                    <Switch
                      id={autoSyncId}
                      checked={syncSettings.autoSync}
                      disabled={!hasSavedToken || isAnyBusy}
                      onCheckedChange={handleToggleAutoSync}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Button
                    type="button"
                    disabled={!hasSavedToken || isAnyBusy}
                    onClick={handleSyncNow}
                    className="flex-1"
                  >
                    {busyAction === "sync" ? (
                      <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <RefreshCw className="size-3.5" aria-hidden="true" />
                    )}
                    Sync now
                  </Button>

                  <Button
                    type="button"
                    variant="outline"
                    disabled={!hasSavedToken || isAnyBusy}
                    onClick={() => handlePush()}
                  >
                    {busyAction === "push" ? (
                      <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <CloudUpload className="size-3.5" aria-hidden="true" />
                    )}
                    Push to Gist
                  </Button>

                  <Button
                    type="button"
                    variant="outline"
                    disabled={!hasSavedToken || isAnyBusy}
                    onClick={() => handlePull()}
                  >
                    {busyAction === "pull" ? (
                      <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <CloudDownload className="size-3.5" aria-hidden="true" />
                    )}
                    Pull from Gist
                  </Button>
                </div>
              </TabsContent>

              <TabsContent value="json" className="space-y-4">
                <div className="space-y-2.5 rounded-lg border border-border/80 p-4">
                  <div className="space-y-0.5">
                    <h3 className="text-sm font-medium text-foreground">Export backup</h3>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      Download all Spaces, Collections, Tabs, and Markdown Notes as a single
                      portable JSON file.
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isAnyBusy}
                    onClick={handleExportJson}
                  >
                    <Download className="size-3.5" aria-hidden="true" />
                    Export JSON
                  </Button>
                </div>

                <div className="space-y-3 rounded-lg border border-border/80 p-4">
                  <div className="space-y-0.5">
                    <h3 className="text-sm font-medium text-foreground">Import backup</h3>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      Restore from an Open TabTab JSON backup file. Files are validated before any
                      changes are made.
                    </p>
                  </div>

                  <fieldset
                    aria-label="Import mode"
                    className="m-0 grid grid-cols-2 gap-2 border-0 p-0"
                  >
                    <button
                      type="button"
                      aria-pressed={importMode === "merge"}
                      onClick={() => setImportMode("merge")}
                      className={cn(
                        "flex cursor-pointer flex-col items-start rounded-lg border p-2.5 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        importMode === "merge"
                          ? "border-primary bg-primary/5 text-foreground"
                          : "border-border/80 text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                      )}
                    >
                      <span className="text-xs font-semibold text-foreground">Merge spaces</span>
                      <span className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                        Append imported spaces alongside your existing workspace.
                      </span>
                    </button>

                    <button
                      type="button"
                      aria-pressed={importMode === "replace"}
                      onClick={() => setImportMode("replace")}
                      className={cn(
                        "flex cursor-pointer flex-col items-start rounded-lg border p-2.5 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        importMode === "replace"
                          ? "border-primary bg-primary/5 text-foreground"
                          : "border-border/80 text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                      )}
                    >
                      <span className="text-xs font-semibold text-foreground">Replace all</span>
                      <span className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                        Overwrite your current workspace with the backup file.
                      </span>
                    </button>
                  </fieldset>

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".json,application/json"
                    onChange={handleFileChange}
                    className="sr-only"
                    aria-label="Choose JSON backup file"
                  />

                  <Button
                    type="button"
                    variant={importMode === "replace" ? "destructive" : "default"}
                    disabled={isAnyBusy}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Upload className="size-3.5" aria-hidden="true" />
                    {importMode === "replace"
                      ? "Choose file to replace all..."
                      : "Choose JSON file to merge..."}
                  </Button>
                </div>

                {jsonFeedback ? <FeedbackBanner feedback={jsonFeedback} /> : null}
              </TabsContent>
            </div>
          </Tabs>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={pendingConflict !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setPendingConflict(null);
          }
        }}
        title={
          pendingConflict?.direction === "push"
            ? "Overwrite newer remote Gist?"
            : "Overwrite newer local workspace?"
        }
        description={
          pendingConflict?.direction === "push"
            ? `Your remote GitHub Gist (${formatExactTimestamp(pendingConflict.remoteUpdatedAt)}) is newer than this local workspace (${formatExactTimestamp(pendingConflict.localUpdatedAt)}). Pushing now will overwrite the remote Gist.`
            : pendingConflict
              ? `This local workspace (${formatExactTimestamp(pendingConflict.localUpdatedAt)}) is newer than your remote GitHub Gist (${formatExactTimestamp(pendingConflict.remoteUpdatedAt)}). Pulling now will replace your local spaces and collections.`
              : ""
        }
        confirmLabel={pendingConflict?.direction === "push" ? "Push anyway" : "Pull anyway"}
        onConfirm={handleConfirmConflict}
      />

      <ConfirmDialog
        open={pendingReplace !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setPendingReplace(null);
          }
        }}
        title="Replace entire workspace?"
        description={
          pendingReplace
            ? `Import "${pendingReplace.fileName}" (${formatCountsSummary(pendingReplace.counts)}) and permanently replace your current workspace?`
            : ""
        }
        confirmLabel="Replace all"
        onConfirm={handleConfirmReplaceImport}
      />
    </>
  );
}

/**
 * Sync & Backup modal providing secret GitHub Gist synchronization (token setup,
 * auto-sync toggle, manual sync/push/pull with overwrite confirmation) and portable
 * JSON backup export/import (Merge or Replace with pre-mutation schema validation).
 */
export function SyncDialog({ open, ...props }: SyncDialogProps) {
  if (!open) {
    return null;
  }

  return <SyncDialogSession {...props} />;
}
