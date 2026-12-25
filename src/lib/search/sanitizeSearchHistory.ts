export const MAX_SEARCH_HISTORY_ITEMS = 25;

/**
 * Storage can contain data written by older builds or corrupted externally.
 * Only keep non-empty string queries, de-duplicated case-insensitively, in
 * their existing order, and never exceed the history limit.
 */
export const sanitizeSearchHistory = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') continue;
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
    if (result.length >= MAX_SEARCH_HISTORY_ITEMS) break;
  }
  return result;
};
