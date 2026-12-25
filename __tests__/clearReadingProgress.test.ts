import {beforeEach, describe, expect, it, jest} from '@jest/globals';

jest.mock('../src/lib/storage/StorageService', () => {
  const values = new Map<string, string>();
  (global as any).__clearProgressValues = values;
  const storage = {
    getString: (key: string) => values.get(key),
    setString: (key: string, value: string) => {
      values.set(key, value);
    },
    delete: (key: string) => {
      values.delete(key);
    },
    getKeys: async () => Array.from(values.keys()),
  };
  return {
    mainStorage: storage,
    createZustandStorage: () => ({
      getItem: (name: string) => storage.getString(name) ?? null,
      setItem: (name: string, value: string) => storage.setString(name, value),
      removeItem: (name: string) => storage.delete(name),
    }),
  };
});

const mockClearSyncedWatchProgress = jest.fn();
jest.mock('../src/lib/sync/syncService', () => ({
  clearSyncedWatchProgress: () => mockClearSyncedWatchProgress(),
}));

import {
  clearLocalReadingProgress,
  READER_PROGRESS_KEY_PREFIX,
} from '../src/lib/clearReadingProgress';
import useContinueWatchingStore, {
  type ContinueWatchingItem,
} from '../src/lib/zustand/continueWatchingStore';

const values = (global as any).__clearProgressValues as Map<string, string>;

const item: ContinueWatchingItem = {
  id: 'comic-1',
  title: 'Comic',
  episode: {title: 'Chapter 1', link: 'chapter-1'},
  type: 'comic',
  providerValue: 'vega',
  infoUrl: 'comic-1',
  position: 2,
  duration: 20,
  updatedAt: 10,
};

describe('clearLocalReadingProgress', () => {
  beforeEach(() => {
    values.clear();
    mockClearSyncedWatchProgress.mockClear();
    useContinueWatchingStore.setState({items: []});
    values.clear();
  });

  it('clears persisted Continue reading entries and notifies subscribers', async () => {
    useContinueWatchingStore.setState({items: [item]});
    let notifications = 0;
    const unsubscribe = useContinueWatchingStore.subscribe(() => {
      notifications++;
    });

    await clearLocalReadingProgress();

    expect(notifications).toBeGreaterThan(0);
    expect(useContinueWatchingStore.getState().items).toEqual([]);
    const persisted = JSON.parse(values.get('continue-watching-storage') || '{}');
    expect(persisted.state.items).toEqual([]);
    expect(mockClearSyncedWatchProgress).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it('deletes per-comic reader positions but keeps unrelated data', async () => {
    values.set(`${READER_PROGRESS_KEY_PREFIX}comic-1`, '{"page":3}');
    values.set(`${READER_PROGRESS_KEY_PREFIX}comic-2`, '{"page":4}');
    values.set('watchlist', '[]');

    await clearLocalReadingProgress();

    expect(values.has(`${READER_PROGRESS_KEY_PREFIX}comic-1`)).toBe(false);
    expect(values.has(`${READER_PROGRESS_KEY_PREFIX}comic-2`)).toBe(false);
    expect(values.get('watchlist')).toBe('[]');
  });
});
