import {MMKV} from '../Mmkv';

export const TRANSLATION_CACHE_PREFIX = 'translation_cache_v4_';
export const TITLE_CACHE_PREFIX = 'translation_title_';
export const MAX_TITLE_CACHE_ENTRIES = 500;

/** Small deterministic FNV-1a hash used to keep cache keys bounded. */
export function hashString(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

export function buildPageCacheKey(
  chapterId: string,
  pageIndex: number,
  imageUrl?: string,
): string {
  const cleanId = encodeURIComponent(chapterId || 'unknown');
  // The same chapter/page index can point at different mirror URLs. Hash
  // the URL into the key so a reload never reuses boxes from another image.
  const imageKey = imageUrl ? `_${hashString(imageUrl)}` : '';
  return `${TRANSLATION_CACHE_PREFIX}${cleanId}_${pageIndex}${imageKey}`;
}

export function readPageCache<T>(key: string): T | null {
  try {
    const cached = MMKV.getString(key);
    if (!cached) return null;
    return JSON.parse(cached) as T;
  } catch {
    return null;
  }
}

export function writePageCache(key: string, value: unknown): void {
  try {
    MMKV.setString(key, JSON.stringify(value));
  } catch {}
}

export function removePageCache(key: string): void {
  try {
    MMKV.removeItem(key);
  } catch {}
}

export function clearAllTranslationCacheEntries(): number {
  let clearedCount = 0;
  try {
    const allKeys: string[] = (MMKV as any).indexer?.getKeys() || [];
    for (const key of allKeys) {
      if (
        key &&
        (key.startsWith(TRANSLATION_CACHE_PREFIX) || key.startsWith(TITLE_CACHE_PREFIX))
      ) {
        MMKV.removeItem(key);
        clearedCount++;
      }
    }
  } catch {}
  return clearedCount;
}

export function buildTitleCacheKey(
  cleanText: string,
  targetLang: string,
  sourceLang: string,
): string | null {
  if (!cleanText) return null;
  return `${TITLE_CACHE_PREFIX}${targetLang}_${sourceLang}_${encodeURIComponent(cleanText)}`;
}

export function readTitleCache<T>(key: string): T | null {
  try {
    const cached = MMKV.getString(key);
    if (!cached) return null;
    return JSON.parse(cached) as T;
  } catch {
    return null;
  }
}

export function writeTitleCacheAndEvict(key: string, value: unknown): void {
  try {
    MMKV.setString(key, JSON.stringify(value));
  } catch {
    return;
  }
  try {
    const allKeys: string[] = (MMKV as any).indexer?.getKeys() || [];
    const titleKeys = allKeys.filter(k => k && k.startsWith(TITLE_CACHE_PREFIX));
    if (titleKeys.length <= MAX_TITLE_CACHE_ENTRIES) return;
    const entries = titleKeys
      .map(k => {
        try {
          const parsed = JSON.parse(MMKV.getString(k) || '') as {timestamp?: number};
          return {key: k, timestamp: parsed.timestamp || 0};
        } catch {
          return {key: k, timestamp: 0};
        }
      })
      .sort((a, b) => a.timestamp - b.timestamp);
    for (const entry of entries.slice(0, titleKeys.length - MAX_TITLE_CACHE_ENTRIES)) {
      MMKV.removeItem(entry.key);
    }
  } catch {}
}
