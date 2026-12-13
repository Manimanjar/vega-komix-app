import {Image as ExpoImage} from 'expo-image';
import {cacheStorage} from '../storage';
import {providerManager} from '../services/ProviderManager';
import {fetchPagesWithFailover} from '../aggregator/failoverLoader';
import {autoDomainResolver} from '../network/autoDomainResolver';
import {cleanHighResImageUrl} from './highResImageCleaner';
import {resolvePageHeaders} from '../../components/reader/usePagePreloader';
import type {ChapterLink, EpisodeLink, PageImage} from '../providers/types';
import type {ConsolidatedChapterLink} from '../aggregator/seriesRoomEngine';

const MANIFEST_TTL_MS = 30 * 60 * 1000;

class InstantChapterLauncher {
  private inFlight = new Map<string, Promise<PageImage[]>>();
  private memoryManifests = new Map<string, {timestamp: number; pages: PageImage[]}>();
  private preloadedUrls = new Set<string>();

  private getManifestKey(chapterLink: string, providerValue: string): string {
    return `chapter_pages_manifest:${providerValue}:${chapterLink}`;
  }

  invalidateChapter(chapterLink: string, providerValue?: string): void {
    if (!chapterLink) return;
    const memKey = providerValue ? `${providerValue}:${chapterLink}` : chapterLink;
    this.memoryManifests.delete(memKey);
    if (providerValue) {
      cacheStorage.delete(this.getManifestKey(chapterLink, providerValue));
    }
  }

  /**
   * Synchronously checks if the chapter's PageImage manifest is already in memory or disk cache
   */
  getCachedPages(chapterLink: string, providerValue?: string): PageImage[] | null {
    if (!chapterLink) return null;
    const now = Date.now();
    const memKey = providerValue ? `${providerValue}:${chapterLink}` : chapterLink;
    const memEntry = this.memoryManifests.get(memKey);
    if (memEntry) {
      if (now - memEntry.timestamp < MANIFEST_TTL_MS) {
        return memEntry.pages;
      }
      this.memoryManifests.delete(memKey);
    }

    if (providerValue) {
      const stored = cacheStorage.getString(this.getManifestKey(chapterLink, providerValue));
      if (stored) {
        try {
          const parsed = JSON.parse(stored);
          if (Array.isArray(parsed) && parsed.length > 0) {
            // Legacy un-timestamped entry: treat as valid once, or refresh lazily
            this.memoryManifests.set(memKey, {timestamp: now, pages: parsed});
            return parsed;
          }
          if (
            parsed &&
            typeof parsed === 'object' &&
            Array.isArray(parsed.pages) &&
            parsed.pages.length > 0 &&
            typeof parsed.timestamp === 'number' &&
            now - parsed.timestamp < MANIFEST_TTL_MS
          ) {
            this.memoryManifests.set(memKey, parsed);
            return parsed.pages;
          }
        } catch {}
      }
    }
    return null;
  }

  /**
   * Preloads the first 6 page image assets into disk/memory cache with resolved headers using ExpoImage
   */
  preloadPageImages(pages: PageImage[]): void {
    if (!Array.isArray(pages) || pages.length === 0) return;

    // Preload first 6 pages immediately in parallel
    const targetPages = pages.slice(0, 6);
    for (const page of targetPages) {
      const rawUrl = page.imageUrl || (page as any).url || (page as any).link || '';
      if (!rawUrl || this.preloadedUrls.has(rawUrl)) continue;

      const url = cleanHighResImageUrl(autoDomainResolver.rewriteUrlWithResolvedDomain(rawUrl));
      this.preloadedUrls.add(rawUrl);

      resolvePageHeaders(url, page.headers)
        .then(headers => {
          ExpoImage.prefetch(url, {
            headers,
            cachePolicy: 'disk',
          }).catch(() => {});
        })
        .catch(() => {});
    }
  }

  /**
   * Silently prefetches chapter pages manifest and preloads Page 1 & Page 2.
   * Deduplicates concurrent calls.
   */
  async preloadChapter(
    chapterLink: string,
    providerValue: string,
    options?: {
      chapterTitle?: string;
      chapterNumber?: number;
      failoverItem?: ConsolidatedChapterLink;
    },
  ): Promise<PageImage[]> {
    if (!chapterLink || !providerValue) return [];

    const cached = this.getCachedPages(chapterLink, providerValue);
    if (cached && cached.length > 0) {
      this.preloadPageImages(cached);
      return cached;
    }

    const dedupeKey = `${providerValue}:${chapterLink}`;
    const existing = this.inFlight.get(dedupeKey);
    if (existing) {
      return existing;
    }

    const promise = (async () => {
      try {
        let results: PageImage[] = [];

        // Attempt failover or direct page fetch
        try {
          const failoverItem =
            options?.failoverItem || ({
              id: chapterLink,
              title: options?.chapterTitle || 'Chapter',
              chapterNumber: options?.chapterNumber || 1,
              link: chapterLink,
            } as ConsolidatedChapterLink);

          const outcome = await fetchPagesWithFailover(failoverItem, providerValue);
          results = outcome.pages;
        } catch {
          results = await providerManager.getPages({
            link: chapterLink,
            providerValue,
            type: 'comic',
          });
        }

        if (Array.isArray(results) && results.length > 0) {
          // Normalize and rewrite URLs through autoDomainResolver
          const normalized: PageImage[] = results
            .map((item: any, idx: number): PageImage | null => {
              const rawUrl =
                typeof item === 'string'
                  ? item
                  : item?.imageUrl || item?.link || item?.url || '';
              const imgUrl = cleanHighResImageUrl(
                autoDomainResolver.rewriteUrlWithResolvedDomain(rawUrl),
              );
              if (!imgUrl) return null;
              return {
                index: typeof item?.index === 'number' ? item.index : idx,
                imageUrl: imgUrl,
                width: item?.width,
                height: item?.height,
                headers: item?.headers,
              };
            })
            .filter((p): p is PageImage => p !== null);

          if (normalized.length > 0) {
            const envelope = {timestamp: Date.now(), pages: normalized};
            this.memoryManifests.set(dedupeKey, envelope);
            cacheStorage.setString(
              this.getManifestKey(chapterLink, providerValue),
              JSON.stringify(envelope),
            );

            // Preload Page 1 and Page 2 into memory/disk
            this.preloadPageImages(normalized);
          }

          return normalized;
        }
      } catch (err) {
        // Background speculative errors should not break the UI
      } finally {
        this.inFlight.delete(dedupeKey);
      }
      return [];
    })();

    this.inFlight.set(dedupeKey, promise);
    return promise;
  }

  /**
   * Silently preloads the start/resume chapter AND the next serial chapter when Info opens
   */
  preloadSerialSequence(
    chapters: (EpisodeLink | ChapterLink)[],
    resumeIndex: number,
    providerValue: string,
    isDescending?: boolean,
  ): void {
    if (!chapters || chapters.length === 0 || !providerValue) return;

    // 1. Preload current / resume chapter
    const current = chapters[resumeIndex];
    if (current?.link) {
      this.preloadChapter(current.link, (current as any).provider || providerValue, {
        chapterTitle: current.title,
        chapterNumber: (current as any).chapterNumber,
      });
    }

    // 2. Preload next chronological chapter (if available)
    const nextIndex = isDescending ? resumeIndex - 1 : resumeIndex + 1;
    if (nextIndex >= 0 && nextIndex < chapters.length) {
      const next = chapters[nextIndex];
      if (next?.link) {
        setTimeout(() => {
          this.preloadChapter(next.link, (next as any).provider || providerValue, {
            chapterTitle: next.title,
            chapterNumber: (next as any).chapterNumber,
          });
        }, 300);
      }
    }
  }
}

export const instantChapterLauncher = new InstantChapterLauncher();
