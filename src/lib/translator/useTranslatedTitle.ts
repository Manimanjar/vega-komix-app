import {useEffect, useState} from 'react';
import {mangaTranslatorEngine} from './mangaTranslatorEngine';
import {needsTitleTranslationText} from './textLanguage';

/**
 * Smart title translation hook powered by the same cached, deduplicated title
 * pipeline as the rest of the app:
 * - Natural English / Western comic titles are left untouched.
 * - Japanese, CJK, Romaji, and foreign titles are translated to the configured
 *   target language with persistent caching (preserving all brackets).
 */
export function useTranslatedTitle(title: string | undefined | null): {
  translated: string;
  original: string;
  isTranslated: boolean;
  needsTranslation: boolean;
} {
  const original = (title ?? '').trim();
  const requiresTranslation = needsTitleTranslationText(original);

  const [translated, setTranslated] = useState<string>(() => {
    if (!original) return '';
    const cached = mangaTranslatorEngine.getCachedTitleTranslation(original);
    if (cached) return cached.translated;
    return original;
  });

  useEffect(() => {
    if (!original) {
      setTranslated('');
      return;
    }

    const cached = mangaTranslatorEngine.getCachedTitleTranslation(original);
    if (cached) {
      setTranslated(cached.translated || original);
      return;
    }

    setTranslated(original);
    if (!requiresTranslation) {
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    mangaTranslatorEngine
      .translateTitle(original, controller.signal)
      .then(result => {
        if (!cancelled) {
          setTranslated(result.translated || original);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [original, requiresTranslation]);

  return {
    translated: translated || original,
    original,
    isTranslated:
      requiresTranslation && translated !== '' && translated !== original,
    needsTranslation: requiresTranslation,
  };
}
