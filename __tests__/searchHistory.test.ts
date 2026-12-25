import {
  MAX_SEARCH_HISTORY_ITEMS,
  sanitizeSearchHistory,
} from '../src/lib/search/sanitizeSearchHistory';

describe('sanitizeSearchHistory', () => {
  it('keeps only trimmed, non-empty strings from corrupted arrays', () => {
    expect(
      sanitizeSearchHistory(['  One Piece  ', null, 42, {query: 'x'}, '', '   ']),
    ).toEqual(['One Piece']);
  });

  it('removes case-insensitive duplicates and caps the list length', () => {
    expect(sanitizeSearchHistory(['Bleach', 'bleach', 'BLEACH', 'Naruto'])).toEqual([
      'Bleach',
      'Naruto',
    ]);
    const many = Array.from({length: 40}, (_, index) => `query-${index}`);
    const result = sanitizeSearchHistory(many);
    expect(result).toHaveLength(MAX_SEARCH_HISTORY_ITEMS);
    expect(result[0]).toBe('query-0');
    expect(result[result.length - 1]).toBe(`query-${MAX_SEARCH_HISTORY_ITEMS - 1}`);
  });

  it('returns an empty list for non-array storage values', () => {
    expect(sanitizeSearchHistory(undefined)).toEqual([]);
    expect(sanitizeSearchHistory(null)).toEqual([]);
    expect(sanitizeSearchHistory('Bleach')).toEqual([]);
    expect(sanitizeSearchHistory({0: 'Bleach'})).toEqual([]);
  });
});
