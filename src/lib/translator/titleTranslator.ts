import {mangaTranslatorEngine} from './mangaTranslatorEngine';
import {needsTitleTranslationText} from './textLanguage';

export interface ProcessedTitleResult {
  originalTitle: string;
  translatedTitle: string;
  needsTranslation: boolean;
}

/**
 * Compatibility facade kept for older imports. Language detection is shared
 * with the translator engine so titles and bubbles agree on what is English,
 * foreign, or romaji.
 */
export function needsTitleTranslation(rawTitle: string): boolean {
  return needsTitleTranslationText(rawTitle);
}

export function getCachedProcessedTitle(
  rawTitle: string,
): ProcessedTitleResult | null {
  const originalTitle = (rawTitle || '').trim();
  if (!originalTitle) return null;
  const needsTranslation = needsTitleTranslation(originalTitle);
  if (!needsTranslation) {
    return {
      originalTitle,
      translatedTitle: originalTitle,
      needsTranslation: false,
    };
  }
  const cached = mangaTranslatorEngine.getCachedTitleTranslation(originalTitle);
  if (!cached || cached.status === 'error') return null;
  return {
    originalTitle,
    translatedTitle: cached.translated || originalTitle,
    needsTranslation: true,
  };
}

export async function processAndTranslateTitle(
  rawTitle: string,
  signal?: AbortSignal,
): Promise<ProcessedTitleResult> {
  const originalTitle = (rawTitle || '').trim();
  if (!originalTitle) {
    return {originalTitle: '', translatedTitle: '', needsTranslation: false};
  }
  const needsTranslation = needsTitleTranslation(originalTitle);
  if (!needsTranslation) {
    return {
      originalTitle,
      translatedTitle: originalTitle,
      needsTranslation: false,
    };
  }
  const result = await mangaTranslatorEngine.translateTitle(originalTitle, signal);
  return {
    originalTitle,
    translatedTitle: result.translated || originalTitle,
    needsTranslation: true,
  };
}
