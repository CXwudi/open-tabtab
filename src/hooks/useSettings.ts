import { useCallback, useEffect, useState } from "react";
import {
  getSettings,
  getSyncSettings,
  mutateSettings,
  subscribeSettings,
  subscribeSyncSettings,
  updateSettings as persistSettingsPatch,
  updateSyncSettings as persistSyncSettingsPatch,
} from "@/services/storage";
import {
  DEFAULT_SYNC_SETTINGS,
  DEFAULT_USER_SETTINGS,
  type SyncSettings,
  type UserSettings,
} from "@/types/schema";

export interface UseSettingsResult {
  settings: UserSettings;
  syncSettings: SyncSettings;
  loading: boolean;
  updateSettings: (patch: Partial<UserSettings>) => Promise<UserSettings>;
  updateSyncSettings: (patch: Partial<SyncSettings>) => Promise<SyncSettings>;
  toggleCollectionCollapsed: (collectionId: string) => Promise<UserSettings>;
  expandCollection: (collectionId: string) => Promise<UserSettings>;
}

/**
 * React hook managing local `UserSettings` and `SyncSettings` in `chrome.storage.local`.
 * Subscribes to cross-tab storage changes and guards initial loads against overwriting newer events.
 */
export function useSettings(): UseSettingsResult {
  const [settings, setSettings] = useState<UserSettings>(() => ({
    ...DEFAULT_USER_SETTINGS,
    collapsedCollectionIds: [...DEFAULT_USER_SETTINGS.collapsedCollectionIds],
  }));
  const [syncSettings, setSyncSettings] = useState<SyncSettings>(() => ({
    ...DEFAULT_SYNC_SETTINGS,
  }));
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    let receivedSettingsUpdate = false;
    let receivedSyncUpdate = false;

    const unsubscribeSettings = subscribeSettings((nextSettings) => {
      if (!cancelled) {
        receivedSettingsUpdate = true;
        setSettings(nextSettings);
      }
    });

    const unsubscribeSync = subscribeSyncSettings((nextSync) => {
      if (!cancelled) {
        receivedSyncUpdate = true;
        setSyncSettings(nextSync);
      }
    });

    void Promise.all([getSettings(), getSyncSettings()])
      .then(([loadedSettings, loadedSync]) => {
        if (!cancelled) {
          if (!receivedSettingsUpdate) {
            setSettings(loadedSettings);
          }
          if (!receivedSyncUpdate) {
            setSyncSettings(loadedSync);
          }
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
      unsubscribeSettings();
      unsubscribeSync();
    };
  }, []);

  const updateSettings = useCallback(async (patch: Partial<UserSettings>) => {
    const next = await persistSettingsPatch(patch);
    setSettings(next);
    return next;
  }, []);

  const updateSyncSettings = useCallback(async (patch: Partial<SyncSettings>) => {
    const next = await persistSyncSettingsPatch(patch);
    setSyncSettings(next);
    return next;
  }, []);

  const toggleCollectionCollapsed = useCallback(async (collectionId: string) => {
    const next = await mutateSettings((current) => {
      const exists = current.collapsedCollectionIds.includes(collectionId);
      const collapsedCollectionIds = exists
        ? current.collapsedCollectionIds.filter((id) => id !== collectionId)
        : [...current.collapsedCollectionIds, collectionId];
      return {
        ...current,
        collapsedCollectionIds,
      };
    });
    setSettings(next);
    return next;
  }, []);

  const expandCollection = useCallback(async (collectionId: string) => {
    const next = await mutateSettings((current) => {
      if (!current.collapsedCollectionIds.includes(collectionId)) {
        return current;
      }
      return {
        ...current,
        collapsedCollectionIds: current.collapsedCollectionIds.filter((id) => id !== collectionId),
      };
    });
    setSettings(next);
    return next;
  }, []);

  return {
    settings,
    syncSettings,
    loading,
    updateSettings,
    updateSyncSettings,
    toggleCollectionCollapsed,
    expandCollection,
  };
}
