import {mainStorage} from './storage/StorageService';
import {clearSyncedWatchProgress} from './sync/syncService';
import useContinueWatchingStore from './zustand/continueWatchingStore';

export const READER_PROGRESS_KEY_PREFIX = 'vega-komix-reader-progress:';

/**
 * Clears per-comic reader positions, playback progress, and Continue reading
 * entries. Library items and downloads are intentionally left untouched.
 */
export const clearLocalReadingProgress = async (): Promise<void> => {
  clearSyncedWatchProgress();
  try {
    const allKeys = (await mainStorage.getKeys()) || [];
    for (const k of allKeys) {
      if (k.startsWith(READER_PROGRESS_KEY_PREFIX)) {
        mainStorage.delete(k);
      }
    }
  } catch {}
  // Use setState so subscribers update and persisted continue-watching-storage
  // is rewritten; mutating getState().items leaves the old list on disk.
  useContinueWatchingStore.setState({items: []});
};
