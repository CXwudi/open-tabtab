import { type Browser, browser } from "wxt/browser";
import { GistSyncError, type GistSyncOptions, autoSyncWithGist } from "@/services/gist-sync";
import { getSyncSettings } from "@/services/storage";
import { STORAGE_KEYS, type SyncSettings, syncSettingsSchema } from "@/types/schema";

export const COMMAND_OPEN_DASHBOARD = "open-dashboard";
export const COMMAND_FOCUS_DASHBOARD = "focus-dashboard";

export const PENDING_SYNC_ALARM_NAME = "open-tabtab:pending-sync";
export const PENDING_SYNC_DELAY_MINUTES = 1;
export const PENDING_SYNC_RETRY_DELAY_MINUTES = 5;
export const MAX_PENDING_SYNC_RETRIES = 3;

const RETRY_COUNT_SESSION_KEY = "open_tabtab:pending_sync_retries";
const NATIVE_NEWTAB_PROTOCOLS = new Set(["chrome:", "edge:", "brave:"]);

let fallbackRetryCount = 0;

function isRetryableSyncError(error: unknown): boolean {
  if (!(error instanceof GistSyncError)) {
    return false;
  }
  if (error.code === "NETWORK_ERROR" || error.code === "RATE_LIMITED") {
    return true;
  }
  if (error.code === "API_ERROR") {
    return error.status === undefined || error.status >= 500;
  }
  return false;
}

async function getAlarmRetryCount(): Promise<number> {
  const sessionStorage = browser.storage?.session;
  if (typeof sessionStorage?.get === "function") {
    try {
      const record = await sessionStorage.get(RETRY_COUNT_SESSION_KEY);
      const value = record[RETRY_COUNT_SESSION_KEY];
      if (typeof value === "number" && Number.isInteger(value) && value >= 0) {
        fallbackRetryCount = value;
        return value;
      }
      return 0;
    } catch {
      return fallbackRetryCount;
    }
  }
  return fallbackRetryCount;
}

async function setAlarmRetryCount(count: number): Promise<void> {
  const normalized = Math.max(0, Math.trunc(count));
  fallbackRetryCount = normalized;
  const sessionStorage = browser.storage?.session;
  if (typeof sessionStorage?.set === "function") {
    try {
      await sessionStorage.set({ [RETRY_COUNT_SESSION_KEY]: normalized });
    } catch {
      // Fall back to in-memory counter when session storage is unavailable.
    }
  }
}

export async function resetPendingSyncRetryCount(): Promise<void> {
  await setAlarmRetryCount(0);
}

export interface PendingSyncAlarmOptions {
  syncOptions?: GistSyncOptions;
  runAutoSync?: typeof autoSyncWithGist;
}

export function shouldSchedulePendingSync(sync: SyncSettings): boolean {
  return sync.autoSync && sync.githubToken.trim().length > 0 && sync.pendingSync;
}

function getExtensionNewTabUrl(): string {
  try {
    return browser.runtime.getURL("/newtab.html").toLowerCase();
  } catch {
    return "";
  }
}

export function isDashboardTabUrl(rawUrl?: string): boolean {
  if (typeof rawUrl !== "string") {
    return false;
  }

  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return false;
  }

  const lower = trimmed.toLowerCase();
  const extensionNewTabUrl = getExtensionNewTabUrl();
  if (
    extensionNewTabUrl &&
    (lower === extensionNewTabUrl ||
      lower.startsWith(`${extensionNewTabUrl}?`) ||
      lower.startsWith(`${extensionNewTabUrl}#`))
  ) {
    return true;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  return (
    NATIVE_NEWTAB_PROTOCOLS.has(parsed.protocol.toLowerCase()) &&
    parsed.hostname.toLowerCase() === "newtab" &&
    (parsed.pathname === "" || parsed.pathname === "/")
  );
}

export function isDashboardTab(tab: Pick<Browser.tabs.Tab, "url" | "pendingUrl">): boolean {
  const candidateUrl = tab.pendingUrl?.trim() ? tab.pendingUrl : tab.url;
  return isDashboardTabUrl(candidateUrl);
}

export async function openNewDashboardTab(windowId?: number): Promise<Browser.tabs.Tab> {
  const url = browser.runtime.getURL("/newtab.html");
  return browser.tabs.create({
    url,
    active: true,
    ...(typeof windowId === "number" ? { windowId } : {}),
  });
}

/**
 * Focuses an existing Open TabTab tab in the target window (matching both the extension's
 * `/newtab.html` URL and native `chrome/edge/brave://newtab/` override tabs) or opens a new one.
 */
export async function focusOrOpenDashboard(windowId?: number): Promise<Browser.tabs.Tab> {
  const queryInfo: Browser.tabs.QueryInfo =
    typeof windowId === "number" ? { windowId } : { lastFocusedWindow: true };
  const tabs = await browser.tabs.query(queryInfo);
  const existing =
    tabs.find((tab) => typeof tab.id === "number" && tab.active && isDashboardTab(tab)) ??
    tabs.find((tab) => typeof tab.id === "number" && isDashboardTab(tab));

  if (existing && typeof existing.id === "number") {
    try {
      const updated = await browser.tabs.update(existing.id, { active: true });
      return updated ?? existing;
    } catch {
      return openNewDashboardTab(windowId);
    }
  }

  return openNewDashboardTab(windowId);
}

export async function handleCommand(command: string, windowId?: number): Promise<void> {
  if (command === COMMAND_OPEN_DASHBOARD) {
    await openNewDashboardTab(windowId);
    return;
  }

  if (command === COMMAND_FOCUS_DASHBOARD) {
    await focusOrOpenDashboard(windowId);
  }
}

export async function reconcilePendingSyncAlarm(): Promise<boolean> {
  const sync = await getSyncSettings();
  if (shouldSchedulePendingSync(sync)) {
    const existing = await browser.alarms.get(PENDING_SYNC_ALARM_NAME);
    if (!existing) {
      await browser.alarms.create(PENDING_SYNC_ALARM_NAME, {
        delayInMinutes: PENDING_SYNC_DELAY_MINUTES,
      });
    }
    return true;
  }

  await browser.alarms.clear(PENDING_SYNC_ALARM_NAME);
  return false;
}

function parseSyncSettingValue(raw: unknown): SyncSettings | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  const parsed = syncSettingsSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export async function handleSyncStorageChange(
  changes: Record<string, Browser.storage.StorageChange>,
  areaName: string,
): Promise<void> {
  if (areaName !== "local") {
    return;
  }

  const syncChange = changes[STORAGE_KEYS.SYNC];
  if (!syncChange) {
    return;
  }

  const newSync = parseSyncSettingValue(syncChange.newValue);
  if (!newSync || !shouldSchedulePendingSync(newSync)) {
    await resetPendingSyncRetryCount();
    await reconcilePendingSyncAlarm();
    return;
  }

  const oldSync = parseSyncSettingValue(syncChange.oldValue);
  const wasAlreadyEligible = oldSync !== null && shouldSchedulePendingSync(oldSync);
  const tokenChanged =
    oldSync !== null && oldSync.githubToken.trim() !== newSync.githubToken.trim();
  const errorCleared =
    oldSync !== null && oldSync.lastSyncError !== null && newSync.lastSyncError === null;
  const workspaceChanged = Boolean(changes[STORAGE_KEYS.WORKSPACE]);

  // Avoid overriding retry backoff or re-arming non-retryable failures when only error metadata changes.
  if (!wasAlreadyEligible || tokenChanged || errorCleared || workspaceChanged) {
    await resetPendingSyncRetryCount();
    await reconcilePendingSyncAlarm();
  }
}

/**
 * Handles the MV3 pending-sync fallback alarm (`open-tabtab:pending-sync`).
 * Arms a bounded 5-minute safety retry alarm *before* network I/O so service worker termination
 * mid-fetch cannot strand `pendingSync`, caps retries at `MAX_PENDING_SYNC_RETRIES`, and stops
 * immediately on terminal client/auth errors (4xx, missing token, invalid payload).
 */
export async function handlePendingSyncAlarm(
  alarm: Pick<Browser.alarms.Alarm, "name">,
  options?: PendingSyncAlarmOptions,
): Promise<void> {
  if (alarm.name !== PENDING_SYNC_ALARM_NAME) {
    return;
  }

  const sync = await getSyncSettings();
  if (!shouldSchedulePendingSync(sync)) {
    await resetPendingSyncRetryCount();
    await browser.alarms.clear(PENDING_SYNC_ALARM_NAME);
    return;
  }

  const attemptCount = await getAlarmRetryCount();
  const nextRetryCount = attemptCount + 1;
  const hasRemainingRetries = nextRetryCount <= MAX_PENDING_SYNC_RETRIES;

  // Arm the bounded fallback alarm before network I/O so SW termination mid-fetch cannot strand pendingSync.
  await setAlarmRetryCount(nextRetryCount);
  if (hasRemainingRetries) {
    await browser.alarms.create(PENDING_SYNC_ALARM_NAME, {
      delayInMinutes: PENDING_SYNC_RETRY_DELAY_MINUTES,
    });
  } else {
    await browser.alarms.clear(PENDING_SYNC_ALARM_NAME);
  }

  const runAutoSync = options?.runAutoSync ?? autoSyncWithGist;

  try {
    await runAutoSync(options?.syncOptions);
    await resetPendingSyncRetryCount();

    const latestSync = await getSyncSettings();
    if (shouldSchedulePendingSync(latestSync)) {
      await browser.alarms.create(PENDING_SYNC_ALARM_NAME, {
        delayInMinutes: PENDING_SYNC_DELAY_MINUTES,
      });
    } else {
      await browser.alarms.clear(PENDING_SYNC_ALARM_NAME);
    }
  } catch (error) {
    if (isRetryableSyncError(error) && hasRemainingRetries) {
      const latestSync = await getSyncSettings();
      if (shouldSchedulePendingSync(latestSync)) {
        return;
      }
    }

    await browser.alarms.clear(PENDING_SYNC_ALARM_NAME);
  }
}

function onActionClicked(tab?: Browser.tabs.Tab): void {
  void focusOrOpenDashboard(tab?.windowId).catch(() => undefined);
}

function onCommand(command: string, tab?: Browser.tabs.Tab): void {
  void handleCommand(command, tab?.windowId).catch(() => undefined);
}

function onStorageChanged(
  changes: Record<string, Browser.storage.StorageChange>,
  areaName: string,
): void {
  void handleSyncStorageChange(changes, areaName).catch(() => undefined);
}

function onLifecycleReconcile(): void {
  void reconcilePendingSyncAlarm().catch(() => undefined);
}

/**
 * Registers all MV3 background event listeners synchronously at worker startup and returns
 * a teardown function used by tests.
 */
export function registerBackgroundListeners(options?: PendingSyncAlarmOptions): () => void {
  const onAlarm = (alarm: Browser.alarms.Alarm) => {
    void handlePendingSyncAlarm(alarm, options).catch(() => undefined);
  };

  browser.action.onClicked.addListener(onActionClicked);
  browser.commands.onCommand.addListener(onCommand);
  browser.storage.onChanged.addListener(onStorageChanged);
  browser.runtime.onStartup.addListener(onLifecycleReconcile);
  browser.runtime.onInstalled.addListener(onLifecycleReconcile);
  browser.alarms.onAlarm.addListener(onAlarm);

  return () => {
    browser.action.onClicked.removeListener(onActionClicked);
    browser.commands.onCommand.removeListener(onCommand);
    browser.storage.onChanged.removeListener(onStorageChanged);
    browser.runtime.onStartup.removeListener(onLifecycleReconcile);
    browser.runtime.onInstalled.removeListener(onLifecycleReconcile);
    browser.alarms.onAlarm.removeListener(onAlarm);
  };
}
