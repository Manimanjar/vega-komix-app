import {InteractionManager, NativeModules} from 'react-native';
import axios from 'axios';
import {Buffer} from 'buffer';
import * as RNFS from '@dr.pogodin/react-native-fs';
import {Image as ExpoImage} from 'expo-image';
import {MMKV} from '../Mmkv';
import {autoDomainResolver} from '../network/autoDomainResolver';
import {resolvePageHeaders} from '../../components/reader/usePagePreloader';
import {settingsStorage} from '../storage';
import {
  TranslatorCustomConfig,
  withTimeout,
  fetchJsonWithTimeout,
  translateSingleGtx,
  translateSingleClients5,
  translateBatchClients5,
  translateSingleMyMemory,
  translateViaCustomEndpoint,
} from './translationProviders';
import {
  analyzeText,
  isLikelyRomaji,
  shouldTranslateText,
  toGoogleLangCode,
  toOcrSpaceLangCode,
} from './textLanguage';
import {
  buildPageCacheKey,
  buildTitleCacheKey,
  clearAllTranslationCacheEntries,
  hashString,
  readPageCache,
  readTitleCache,
  removePageCache,
  writePageCache,
  writeTitleCacheAndEvict,
} from './translationCache';
import {
  applyRomajiCandidate,
  buildRomajiInputToolsUrl,
  getRomajiWords,
} from './romajiSupport';

export type BubbleFontWeight = 'regular' | 'bold' | 'black';

export interface BoundingBoxRatio {
  xRatio: number; // 0.0 to 1.0
  yRatio: number; // 0.0 to 1.0
  wRatio: number; // 0.0 to 1.0
  hRatio: number; // 0.0 to 1.0
}

export interface RawLineBlock {
  text: string;
  box: BoundingBoxRatio;
  isVertical?: boolean;
  fontRatio?: number;
  bgColor?: string;
  textColor?: string;
  fontWeight?: BubbleFontWeight;
}

export interface TranslatedBubble {
  id: string;
  originalText: string;
  translatedText: string;
  box: BoundingBoxRatio;
  isVertical?: boolean;
  fontRatio?: number;
  bgColor?: string;
  textColor?: string;
  fontWeight?: BubbleFontWeight;
}

export interface PageTranslationResult {
  chapterId: string;
  pageIndex: number;
  /** Image URL used for OCR; keeps mirrors/reloads from sharing stale boxes. */
  imageUrl?: string;
  bubbles: TranslatedBubble[];
  timestamp: number;
  status: 'cached' | 'translated' | 'empty' | 'error';
  ocrEngine?: 'mlKit' | 'ocrSpace' | 'cache';
  translateEngine?: 'googleGtx' | 'lingva' | 'pollinations' | 'customLlm' | 'cache';
  fallbackNotice?: string;
  elapsedMs?: number;
  errorMessage?: string;
  sourceLang?: string;
  targetLang?: string;
  /** True when the job was cancelled (toggle OFF / chapter switch / config change). */
  aborted?: boolean;
}

export type TranslationStatus = 'idle' | 'translating' | 'translated' | 'error';

export type TranslationJobStage = 'ocr' | 'translating';

export interface ActiveTranslationJob {
  chapterId: string;
  pageIndex: number;
  stage: TranslationJobStage;
}

export interface TranslationEngineState {
  status: TranslationStatus;
  activeCount: number;
  /** In-flight page jobs with chapter + stage metadata (lets the reader tell
   * foreground translation apart from background prefetch and OCR from
   * bubble translation). */
  activeJobs?: ActiveTranslationJob[];
  currentPageIndex?: number;
  currentStage?: TranslationJobStage;
  ocrEngine?: 'mlKit' | 'ocrSpace' | 'cache';
  translateEngine?: 'googleGtx' | 'lingva' | 'pollinations' | 'customLlm' | 'cache';
  fallbackNotice?: string;
  errorMessage?: string;
  lastElapsedMs?: number;
}

const TRANSLATOR_CONFIG_KEY = 'vega-komix-custom-translator-config';
const MAX_CONCURRENT_TITLE_TRANSLATIONS = 3;
const MLKIT_OCR_TIMEOUT_MS = 9000;
const OCR_SPACE_COMPRESS_MAX_BYTES = 700000;
const ROMAJI_CACHE_LIMIT = 600;
const INTERACTION_DELAY_CAP_MS = 60;
const TRANSLATION_BATCH_SIZE = 8;
const TRANSLATION_BATCH_MAX_CHARS = 1200;
const TRANSLATION_CONCURRENCY = 4;

function parseFontWeight(value: unknown): BubbleFontWeight | undefined {
  if (value === 'regular' || value === 'bold' || value === 'black') return value;
  return undefined;
}

function normalizeWeight(weights: BubbleFontWeight[]): BubbleFontWeight | undefined {
  if (weights.length === 0) return undefined;
  if (weights.includes('black')) return 'black';
  if (weights.includes('bold')) return 'bold';
  return 'regular';
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const safeLimit = Math.max(1, Math.min(limit, items.length || 1));
  const runners = Array.from({length: Math.min(safeLimit, items.length)}, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await worker(items[index]);
    }
  });
  await Promise.all(runners);
  return results;
}

export interface TitleTranslationResult {
  original: string;
  translated: string;
  status: 'cached' | 'translated' | 'unchanged' | 'error';
  timestamp: number;
}

type TranslationEngineUsed = 'googleGtx' | 'lingva' | 'pollinations' | 'customLlm';

interface TranslationOutItem {
  text: string;
  detectedLang?: string;
  isRomaji?: boolean;
  engineUsed?: TranslationEngineUsed;
  failed?: boolean;
}

interface PreparedTranslationItem {
  index: number;
  original: string;
  apiText: string;
  sl: string;
  isRomaji: boolean;
  /** Nearby dialogue used as context only; output order stays per-item. */
  contextBefore: string[];
  contextAfter: string[];
}

class MangaTranslatorEngine {
  private activeControllers = new Map<string, AbortController>();
  private activeJobs = new Map<string, Promise<PageTranslationResult>>();
  private activeJobInfo = new Map<string, ActiveTranslationJob>();
  private titleJobs = new Map<string, Promise<TitleTranslationResult>>();
  private activeTitleTranslations = 0;
  private titleQueue: Array<() => void> = [];
  private romajiCache = new Map<string, string>();
  // Once a chapter's script is known (from the first successful page), later
  // pages can use the matching single ML Kit recognizer instead of running
  // all four auto models on every page. Cleared for a chapter if an OCR pass
  // comes back empty so a wrong guess never sticks.
  private chapterScriptHints = new Map<string, 'jpn' | 'kor' | 'chs' | 'eng'>();
  private statusListeners = new Set<(status: TranslationStatus, pageIndex?: number) => void>();
  private engineStateListeners = new Set<(state: TranslationEngineState) => void>();
  private currentStatus: TranslationStatus = 'idle';
  private engineState: TranslationEngineState = {
    status: 'idle',
    activeCount: 0,
    activeJobs: [],
  };

  /**
   * OCR.space is a third-party service and requires a user-supplied API key.
   * No public/shared keys are bundled with the app.
   */
  private getOcrApiKey(): string | null {
    const key = (settingsStorage.getOcrSpaceApiKey() || '').trim();
    return key || null;
  }

  /**
   * Subscribe to translation engine status changes
   */
  public subscribeStatus(listener: (status: TranslationStatus, pageIndex?: number) => void): () => void {
    this.statusListeners.add(listener);
    listener(this.currentStatus);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  /**
   * Subscribe to detailed engine telemetry (OCR/translation engine, fallbacks, errors, timings)
   */
  public subscribeEngineState(listener: (state: TranslationEngineState) => void): () => void {
    this.engineStateListeners.add(listener);
    listener(this.engineState);
    return () => {
      this.engineStateListeners.delete(listener);
    };
  }

  public getEngineState(): TranslationEngineState {
    return this.engineState;
  }

  private emitEngineState(patch: Partial<TranslationEngineState>): void {
    this.engineState = {
      ...this.engineState,
      ...patch,
      activeCount: this.activeJobs.size,
      activeJobs: Array.from(this.activeJobInfo.values()),
    };
    this.currentStatus = this.engineState.status;
    this.statusListeners.forEach(listener => {
      try {
        listener(this.engineState.status, this.engineState.currentPageIndex);
      } catch {}
    });
    this.engineStateListeners.forEach(listener => {
      try {
        listener(this.engineState);
      } catch {}
    });
  }

  private notifyStatus(status: TranslationStatus, pageIndex?: number): void {
    this.emitEngineState({status, currentPageIndex: pageIndex});
  }

  /**
   * Build persistent cache key for a page
   */
  /**
   * Retrieve cached translation from MMKV (0ms instant return)
   */
  public getCachedPageTranslation(
    chapterId: string,
    pageIndex: number,
    imageUrl?: string,
  ): PageTranslationResult | null {
    const key = buildPageCacheKey(chapterId, pageIndex, imageUrl);
    const parsed = readPageCache<PageTranslationResult>(key);
    if (parsed) {
      // Never serve a cached page produced for a different target/source
      // configuration; legacy entries without metadata remain readable.
      const currentTarget = toGoogleLangCode(settingsStorage.getTranslationTargetLang() || 'en');
      const currentSource = settingsStorage.getTranslationSourceLang() || 'auto';
      if (parsed.targetLang && parsed.targetLang !== currentTarget) return null;
      if (parsed.sourceLang && parsed.sourceLang !== currentSource) return null;
      if (imageUrl && parsed.imageUrl && parsed.imageUrl !== imageUrl) return null;
      return parsed;
    }
    return null;
  }

  /**
   * Save page translation into MMKV
   */
  public savePageTranslation(result: PageTranslationResult): void {
    const key = buildPageCacheKey(result.chapterId, result.pageIndex, result.imageUrl);
    const enriched: PageTranslationResult = {
      ...result,
      targetLang: result.targetLang || toGoogleLangCode(settingsStorage.getTranslationTargetLang() || 'en'),
      sourceLang: result.sourceLang || settingsStorage.getTranslationSourceLang() || 'auto',
    };
    writePageCache(key, enriched);
  }

  /**
   * Clear cached translation for a specific page
   */
  public clearPageTranslation(
    chapterId: string,
    pageIndex: number,
    imageUrl?: string,
  ): void {
    removePageCache(buildPageCacheKey(chapterId, pageIndex, imageUrl));
  }

  /**
   * Wipe all cached translations from MMKV storage
   */
  public async clearAllTranslationCache(): Promise<number> {
    return clearAllTranslationCacheEntries();
  }

  /**
   * Abort jobs matching a predicate and keep engine status/telemetry in sync.
   * Cancelling must never leave the engine stuck in 'translating' (which the
   * reader would otherwise render as a completed/green translation).
   */
  private abortJobs(
    shouldAbort: (jobKey: string, info: ActiveTranslationJob | undefined) => boolean,
  ): boolean {
    let abortedAny = false;
    for (const [jobKey, controller] of Array.from(this.activeControllers.entries())) {
      const info = this.activeJobInfo.get(jobKey);
      if (!shouldAbort(jobKey, info)) continue;
      controller.abort();
      this.activeControllers.delete(jobKey);
      this.activeJobs.delete(jobKey);
      this.activeJobInfo.delete(jobKey);
      abortedAny = true;
    }
    // Drop any orphaned bookkeeping (should not normally happen).
    for (const jobKey of Array.from(this.activeJobs.keys())) {
      if (!this.activeControllers.has(jobKey)) {
        this.activeJobs.delete(jobKey);
        this.activeJobInfo.delete(jobKey);
        abortedAny = true;
      }
    }
    if (abortedAny) {
      const remainingJobs = Array.from(this.activeJobInfo.values());
      if (remainingJobs.length === 0) {
        this.emitEngineState({
          status: 'idle',
          currentPageIndex: undefined,
          currentStage: undefined,
          errorMessage: undefined,
        });
      } else {
        const current = remainingJobs.find(
          job => job.pageIndex === this.engineState.currentPageIndex,
        ) || remainingJobs[0];
        this.emitEngineState({
          status: 'translating',
          currentPageIndex: current.pageIndex,
          currentStage: current.stage,
        });
      }
    }
    return abortedAny;
  }

  /**
   * Cancel in-flight translation for a specific page
   */
  public cancelPageTranslation(chapterId: string, pageIndex: number, imageUrl?: string): void {
    const imageHash = imageUrl ? `_${hashString(imageUrl)}` : null;
    this.abortJobs((jobKey, info) => {
      if (imageHash && !jobKey.endsWith(imageHash)) return false;
      return info
        ? info.chapterId === chapterId && info.pageIndex === pageIndex
        : jobKey.startsWith(`${chapterId}_${pageIndex}`);
    });
  }

  /**
   * Cancel all in-flight translations for a chapter (e.g. toggle OFF, chapter switch / unmount)
   */
  public cancelChapterTranslations(chapterId?: string): void {
    this.abortJobs((jobKey, info) => {
      if (!chapterId) return true;
      return info ? info.chapterId === chapterId : jobKey.startsWith(`${chapterId}_`);
    });
  }

  /** Update the visible pipeline stage (OCR -> bubble translation) for a job. */
  private updateJobStage(jobKey: string, stage: TranslationJobStage): void {
    const info = this.activeJobInfo.get(jobKey);
    if (!info || info.stage === stage) return;
    this.activeJobInfo.set(jobKey, {...info, stage});
    const patch: Partial<TranslationEngineState> = {};
    if (this.engineState.currentPageIndex === info.pageIndex) {
      patch.currentStage = stage;
    }
    this.emitEngineState(patch);
  }

  /**
   * Get custom translator config if user configured in Settings
   */
  public getCustomConfig(): TranslatorCustomConfig {
    try {
      const raw = MMKV.getString(TRANSLATOR_CONFIG_KEY);
      if (raw) return JSON.parse(raw);
    } catch {}
    return {};
  }

  public saveCustomConfig(config: TranslatorCustomConfig): void {
    try {
      MMKV.setString(TRANSLATOR_CONFIG_KEY, JSON.stringify(config));
    } catch {}
  }

  /**
   * Detect predominant language from comic metadata or text hints
   */
  public detectLanguageHint(
    titleOrTags?: string,
  ): 'auto' | 'jpn' | 'kor' | 'chs' | 'eng' | 'spa' | 'fre' | 'ger' | 'rus' | 'por' | 'ita' {
    if (!titleOrTags) return 'auto';
    const lower = titleOrTags.toLowerCase();
    if (lower.includes('manhwa') || lower.includes('korean') || /[\uac00-\ud7af]/.test(titleOrTags)) {
      return 'kor';
    }
    if (lower.includes('manhua') || lower.includes('chinese') || /[\u4e00-\u9fa5]/.test(titleOrTags)) {
      return 'chs';
    }
    if (/[\u3040-\u30ff]/.test(titleOrTags) || lower.includes('japanese') || lower.includes('raw')) {
      return 'jpn';
    }
    if (lower.includes('spanish') || lower.includes('espanol') || lower.includes('español')) {
      return 'spa';
    }
    if (lower.includes('french') || lower.includes('français') || lower.includes('francais')) {
      return 'fre';
    }
    if (lower.includes('german') || lower.includes('deutsch')) {
      return 'ger';
    }
    if (lower.includes('russian') || /[\u0400-\u04ff]/.test(titleOrTags)) {
      return 'rus';
    }
    if (lower.includes('portuguese') || lower.includes('português')) {
      return 'por';
    }
    if (lower.includes('italian') || lower.includes('italiano')) {
      return 'ita';
    }
    if (lower.includes('english') || lower.includes('translated')) {
      return 'auto';
    }
    return 'auto';
  }

  /**
   * Title translation: plain-text titles through the same zero-key
   * pipeline as page bubbles (romaji conversion + Google GTX -> clients5
   * mirror -> MyMemory; optional custom LLM endpoint). Results are cached by
   * title string + target language, in-flight duplicates share one request,
   * and at most 3 title translations run at once so a screen of cards cannot
   * fire one request per card.
   */
  public getCachedTitleTranslation(text: string): TitleTranslationResult | null {
    const key = this.getTitleCacheKey(text);
    if (!key) return null;
    const parsed = readTitleCache<TitleTranslationResult>(key);
    if (parsed) {
      // Never serve an error/aborted result from cache.
      if (parsed.status !== 'error') return parsed;
      removePageCache(key);
    }
    return null;
  }

  public async translateTitle(
    text: string,
    signal?: AbortSignal,
  ): Promise<TitleTranslationResult> {
    const original = (text || '').trim();
    if (!original) {
      return {original, translated: '', status: 'unchanged', timestamp: Date.now()};
    }
    const cached = this.getCachedTitleTranslation(original);
    if (cached) {
      return {...cached, status: 'cached'};
    }
    const jobKey = this.getTitleCacheKey(original) || original;
    const existing = this.titleJobs.get(jobKey);
    if (existing) return existing;

    const job = this.runTitleTranslation(original, jobKey, signal);
    this.titleJobs.set(jobKey, job);
    try {
      return await job;
    } finally {
      this.titleJobs.delete(jobKey);
    }
  }

  private async runTitleTranslation(
    original: string,
    jobKey: string,
    signal?: AbortSignal,
  ): Promise<TitleTranslationResult> {
    try {
      await this.waitForTitleSlot(signal);
      if (signal?.aborted) {
        return {original, translated: original, status: 'error', timestamp: Date.now()};
      }
      this.activeTitleTranslations++;
      try {
        const results = await this.translateBubblesUncensored(
          [{text: original, box: {xRatio: 0, yRatio: 0, wRatio: 1, hRatio: 1}}],
          signal,
        );
        // An aborted job must not be cached as "unchanged": the fallback
        // returns the input text on abort, which looks identical. Likewise a
        // failed network item must never poison the title cache as unchanged.
        const first: any = results?.[0];
        if (signal?.aborted || (first && typeof first === 'object' && first.failed)) {
          return {original, translated: original, status: 'error', timestamp: Date.now()};
        }
        const rawTranslated =
          typeof first === 'string'
            ? first
            : typeof first?.text === 'string'
              ? first.text
              : '';
        const translated = rawTranslated.trim() || original;
        const changed = translated.toLowerCase() !== original.toLowerCase();
        const result: TitleTranslationResult = {
          original,
          translated,
          status: changed ? 'translated' : 'unchanged',
          timestamp: Date.now(),
        };
        // Only persist if the language configuration is still the one this
        // job was started for; otherwise the cache entry would be mislabeled.
        if (this.getTitleCacheKey(original) === jobKey) {
          this.saveTitleTranslation(result);
        }
        return result;
      } finally {
        this.activeTitleTranslations--;
        const next = this.titleQueue.shift();
        next?.();
      }
    } catch {
      return {original, translated: original, status: 'error', timestamp: Date.now()};
    }
  }

  private waitForTitleSlot(signal?: AbortSignal): Promise<void> {
    if (this.activeTitleTranslations < MAX_CONCURRENT_TITLE_TRANSLATIONS) {
      return Promise.resolve();
    }
    return new Promise<void>(resolve => {
      const entry = () => resolve();
      this.titleQueue.push(entry);
      signal?.addEventListener(
        'abort',
        () => {
          const idx = this.titleQueue.indexOf(entry);
          if (idx >= 0) this.titleQueue.splice(idx, 1);
          resolve();
        },
        {once: true},
      );
    });
  }

  private getTitleCacheKey(text: string): string | null {
    const clean = (text || '').trim();
    if (!clean) return null;
    const target = toGoogleLangCode(settingsStorage.getTranslationTargetLang() || 'en');
    const source = settingsStorage.getTranslationSourceLang() || 'auto';
    return buildTitleCacheKey(clean, target, source);
  }

  private saveTitleTranslation(result: TitleTranslationResult): void {
    const key = this.getTitleCacheKey(result.original);
    if (!key) return;
    writeTitleCacheAndEvict(key, result);
  }

  private async resolveOcrSource(
    cleanUrl: string,
    headers?: Record<string, string>,
  ): Promise<{source: string; reqHeaders: Record<string, string>}> {
    if (!cleanUrl.startsWith('file://') && !cleanUrl.startsWith('/') && !cleanUrl.startsWith('content://')) {
      try {
        const getCachePath = (ExpoImage as any)?.getCachePathAsync;
        if (typeof getCachePath === 'function') {
          const cachedPath = await getCachePath(cleanUrl);
          if (cachedPath && typeof cachedPath === 'string') {
            return {
              source: cachedPath.startsWith('file://') ? cachedPath : `file://${cachedPath}`,
              reqHeaders: {},
            };
          }
        }
      } catch {}
    }

    const reqHeaders = await resolvePageHeaders(cleanUrl, headers);
    return {source: cleanUrl, reqHeaders};
  }

  /**
   * Stage 1: On-device ML Kit OCR + color sampling (fast, exact coords),
   * with explicit error reporting so failures trigger fallback & user visibility.
   */
  private getMlKitTimeoutMs(
    naturalWidth?: number,
    naturalHeight?: number,
  ): number {
    const w = Number(naturalWidth) || 0;
    const h = Number(naturalHeight) || 0;
    if (w <= 0 || h <= 0 || h <= w * 2) return MLKIT_OCR_TIMEOUT_MS;
    // Tall webtoon strips are cut into ~1600px tiles natively. The first tile
    // runs script auto-detection, the rest reuse that recognizer in parallel,
    // so the JS watchdog must allow a little more time than a single page.
    const scale = Math.min(1, 1200 / w);
    const maxTileOrigH = Math.max(1, Math.ceil(1600 / scale));
    const tiles = Math.max(1, Math.ceil(h / maxTileOrigH));
    return Math.min(20000, MLKIT_OCR_TIMEOUT_MS + Math.max(0, tiles - 1) * 2500);
  }

  private async tryNativeMlKitOcr(
    cleanUrl: string,
    languageHint: string,
    headers?: Record<string, string>,
    naturalWidth?: number,
    naturalHeight?: number,
  ): Promise<{
    lines: RawLineBlock[];
    succeeded: boolean;
    errorReason?: string;
    scriptUsed?: 'jpn' | 'kor' | 'chs' | 'eng';
    imageWidth?: number;
    imageHeight?: number;
  }> {
    const ocrModule = (NativeModules as any)?.VegaMangaOcr;
    if (!ocrModule || typeof ocrModule.recognizeTextAndColors !== 'function') {
      return {lines: [], succeeded: false, errorReason: 'ML Kit native module unavailable'};
    }

    try {
      const {source, reqHeaders} = await this.resolveOcrSource(cleanUrl, headers);
      const res = await withTimeout(
        Promise.resolve(ocrModule.recognizeTextAndColors(source, languageHint, reqHeaders)),
        this.getMlKitTimeoutMs(naturalWidth, naturalHeight),
        'ML Kit OCR timed out',
      );
      const imgW = Number(res?.width) || 0;
      const imgH = Number(res?.height) || 0;
      const lines = Array.isArray(res?.lines) ? res.lines : [];
      const scriptRaw = String(res?.scriptUsed || '').toLowerCase();
      const scriptUsed: 'jpn' | 'kor' | 'chs' | 'eng' | undefined =
        scriptRaw === 'japanese' || scriptRaw === 'jpn'
          ? 'jpn'
          : scriptRaw === 'korean' || scriptRaw === 'kor'
            ? 'kor'
            : scriptRaw === 'chinese' || scriptRaw === 'chs'
              ? 'chs'
              : scriptRaw === 'latin' || scriptRaw === 'eng'
                ? 'eng'
                : undefined;
      if (imgW <= 0 || imgH <= 0) {
        return {lines: [], succeeded: false, errorReason: 'ML Kit returned invalid image dimensions'};
      }

      const rawLines: RawLineBlock[] = [];
      for (const l of lines) {
        const text = String(l?.text || '').trim();
        const x = Number(l?.x) || 0;
        const y = Number(l?.y) || 0;
        const w = Number(l?.w) || 0;
        const h = Number(l?.h) || 0;
        if (!text || w <= 0 || h <= 0) continue;

        const isVertical = Boolean(l?.isVertical) || h > w * 1.35;
        const charDim = isVertical ? w : h;
        // Estimated glyph size (not the full line box height) so the overlay
        // can draw the translation at the original visual size.
        const fontRatio = Math.max(0.006, Math.min(0.2, (charDim * 0.84) / imgH));
        const fontWeight = parseFontWeight(l?.fontWeight);

        rawLines.push({
          text,
          isVertical,
          fontRatio,
          fontWeight,
          bgColor: typeof l?.bgColor === 'string' ? l.bgColor : undefined,
          textColor: typeof l?.textColor === 'string' ? l.textColor : undefined,
          box: {
            xRatio: Math.max(0, Math.min(1, x / imgW)),
            yRatio: Math.max(0, Math.min(1, y / imgH)),
            wRatio: Math.max(0.008, Math.min(1, w / imgW)),
            hRatio: Math.max(0.008, Math.min(1, h / imgH)),
          },
        });
      }

      return {lines: rawLines, succeeded: true, scriptUsed, imageWidth: imgW, imageHeight: imgH};
    } catch (err: any) {
      const code = err?.code ? `${err.code}: ` : '';
      return {
        lines: [],
        succeeded: false,
        errorReason: `${code}${err?.message || 'ML Kit OCR failed'}`,
      };
    }
  }

  public async extractAndClusterBubbles(
    imageUrl: string,
    naturalWidth?: number,
    naturalHeight?: number,
    languageHint: 'auto' | 'jpn' | 'kor' | 'chs' | 'eng' | 'spa' | 'fre' | 'ger' | 'rus' | 'por' | 'ita' = 'auto',
    signal?: AbortSignal,
    headers?: Record<string, string>,
  ): Promise<RawLineBlock[]> {
    const res = await this.extractOcrWithMeta(
      imageUrl,
      naturalWidth,
      naturalHeight,
      languageHint,
      signal,
      headers,
    );
    return res.lines;
  }

  private async extractOcrWithMeta(
    imageUrl: string,
    naturalWidth?: number,
    naturalHeight?: number,
    languageHint: 'auto' | 'jpn' | 'kor' | 'chs' | 'eng' | 'spa' | 'fre' | 'ger' | 'rus' | 'por' | 'ita' = 'auto',
    signal?: AbortSignal,
    headers?: Record<string, string>,
  ): Promise<{
    lines: RawLineBlock[];
    ocrEngine: 'mlKit' | 'ocrSpace';
    fallbackNotice?: string;
    scriptUsed?: 'jpn' | 'kor' | 'chs' | 'eng';
    imageWidth?: number;
    imageHeight?: number;
  }> {
    if (!imageUrl) return {lines: [], ocrEngine: 'mlKit'};

    const cleanUrl = autoDomainResolver.rewriteUrlWithResolvedDomain(imageUrl);
    const selectedEngine = settingsStorage.getTranslationEngine();
    const userOcrKey = this.getOcrApiKey();
    const cloudFallbackAllowed =
      settingsStorage.isCloudOcrFallbackEnabled() && Boolean(userOcrKey);
    const explicitCloudEngine = selectedEngine === 'ocrSpaceAuto';
    let fallbackNotice: string | undefined;

    if (!explicitCloudEngine && languageHint !== 'rus') {
      // 1. Primary: On-device ML Kit OCR + color sampling.
      const mlRes = await this.tryNativeMlKitOcr(
        cleanUrl,
        languageHint,
        headers,
        naturalWidth,
        naturalHeight,
      );
      if (signal?.aborted) return {lines: [], ocrEngine: 'mlKit'};

      if (mlRes.succeeded && mlRes.lines.length > 0) {
        return {
          lines: mlRes.lines,
          ocrEngine: 'mlKit',
          scriptUsed: mlRes.scriptUsed,
          imageWidth: mlRes.imageWidth,
          imageHeight: mlRes.imageHeight,
        };
      }

      if (mlRes.succeeded && mlRes.lines.length === 0) {
        // Zero recognized lines can be a recognition miss rather than a blank
        // page. Retry with cloud OCR when the user enabled it; otherwise
        // return an uncached empty result so a future visit can try again.
        if (!cloudFallbackAllowed) {
          return {
            lines: [],
            ocrEngine: 'mlKit',
            imageWidth: mlRes.imageWidth,
            imageHeight: mlRes.imageHeight,
          };
        }
        fallbackNotice = 'ML Kit found no text -> Retrying with Cloud OCR.space';
      } else {
        if (!cloudFallbackAllowed) {
          const reason = mlRes.errorReason || 'unavailable';
          const why = !settingsStorage.isCloudOcrFallbackEnabled()
            ? 'cloud OCR fallback is disabled in Settings'
            : 'no OCR.space API key is configured in Settings';
          throw new Error(`ML Kit OCR failed (${reason}); ${why}`);
        }
        fallbackNotice = `ML Kit failed (${mlRes.errorReason || 'unavailable'}) -> Switched to Cloud OCR.space`;
      }
      this.emitEngineState({ocrEngine: 'ocrSpace', fallbackNotice});
    }

    // 2. Cloud OCR.space (explicit legacy mode, Cyrillic, or opted-in fallback)
    if (!userOcrKey) {
      throw new Error(
        'OCR.space requires a personal API key. Add one in Settings -> AI Live Translator Settings, or switch back to on-device ML Kit OCR.',
      );
    }
    const {source, reqHeaders} = await this.resolveOcrSource(cleanUrl, headers);

    let base64Payload = '';
    let ocrUploadWidth = 0;
    let ocrUploadHeight = 0;
    const ocrModule = (NativeModules as any)?.VegaMangaOcr;
    if (ocrModule && typeof ocrModule.compressImageForOcr === 'function') {
      try {
        const compressed = await ocrModule.compressImageForOcr(
          source,
          reqHeaders,
          OCR_SPACE_COMPRESS_MAX_BYTES,
        );
        if (typeof compressed === 'string') {
          base64Payload = compressed;
        } else if (compressed && typeof compressed.base64 === 'string') {
          base64Payload = compressed.base64;
          ocrUploadWidth = Number(compressed.width) || 0;
          ocrUploadHeight = Number(compressed.height) || 0;
        }
      } catch {}
    }

    if (!base64Payload) {
      if (source.startsWith('file://') || source.startsWith('/')) {
        const filePath = source.replace('file://', '');
        const exists = await RNFS.exists(filePath);
        if (exists) {
          base64Payload = await RNFS.readFile(filePath, 'base64');
        }
      } else {
        const response = await axios.get(source, {
          responseType: 'arraybuffer',
          headers: reqHeaders,
          timeout: 5000,
          signal,
        });
        const buffer = Buffer.from(response.data);
        base64Payload = buffer.toString('base64');
      }
    }

    if (!base64Payload) {
      throw new Error('Failed to retrieve image data for OCR');
    }

    // Multi-provider OCR.space pipeline. Auth/quota failures rotate to the
    // next key for the SAME language; a successful-but-empty result advances
    // to the next language candidate instead of caching a blank page. This
    // avoids silently downgrading Japanese scans to the English model on a
    // bad public key.
    const rawLines: RawLineBlock[] = [];
    let ocrSuccess = false;
    let emptySuccess = false;
    let lastOcrError = '';
    let ocrImageWidth = 0;
    let ocrImageHeight = 0;

    const languageCandidates: string[] = [];
    const addLanguage = (lang: string) => {
      if (lang && !languageCandidates.includes(lang)) languageCandidates.push(lang);
    };
    if (languageHint === 'auto') {
      addLanguage('jpn');
      addLanguage('kor');
      addLanguage('chs');
      addLanguage('eng');
    } else {
      addLanguage(toOcrSpaceLangCode(languageHint));
      addLanguage('eng');
    }

    let langIndex = 0;
    let requestCount = 0;
    const maxOcrRequests = 6;
    let attemptNumber = 0;
    let transientRetries = 0;

    while (requestCount < maxOcrRequests && langIndex < languageCandidates.length) {
      if (signal?.aborted) return {lines: [], ocrEngine: 'ocrSpace', fallbackNotice};
      const attemptLang = languageCandidates[langIndex];
      const apiKey = userOcrKey;
      requestCount++;
      attemptNumber++;
      let advanceLanguage = false;

      try {
        const formData = new URLSearchParams();
        formData.append('apikey', apiKey);
        formData.append('base64Image', `data:image/jpeg;base64,${base64Payload}`);
        formData.append('language', attemptLang);
        formData.append('isOverlayRequired', 'true');
        formData.append('OCREngine', '2');
        formData.append('scale', attemptNumber > 1 ? 'true' : 'false');
        if (attemptNumber > 1) {
          formData.append('detectOrientation', 'true');
        }

        const ocrRes = await axios.post('https://api.ocr.space/parse/image', formData.toString(), {
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          timeout: 5000,
          signal,
        });

        if (ocrRes.data?.IsErroredOnProcessing) {
          const errMsg = Array.isArray(ocrRes.data?.ErrorMessage)
            ? ocrRes.data.ErrorMessage.join('; ')
            : String(ocrRes.data?.ErrorMessage || 'OCR.space processing error');
          lastOcrError = errMsg;
          if (/invalid|apikey|api key|unauthor|forbidden|quota|limit|exceed|denied/i.test(errMsg)) {
            // The user-supplied key was rejected (invalid/expired/quota).
            // Retrying the same key for other languages cannot succeed.
            break;
          }
          advanceLanguage = true;
        } else {
          const parsedResults = ocrRes.data?.ParsedResults;
          const lines = Array.isArray(parsedResults) ? parsedResults[0]?.TextOverlay?.Lines : null;
          if (Array.isArray(parsedResults) && parsedResults.length > 0 && Array.isArray(lines)) {
            if (lines.length === 0) {
              // Wrong-model/blank result: another language candidate may still
              // contain text, so advance instead of stopping on an empty page.
              emptySuccess = true;
              advanceLanguage = true;
            } else {
              // OCR.space coordinates are in the uploaded (possibly compressed)
              // image's pixel space. Prefer the measured upload dimensions;
              // fall back to natural dimensions for raw/uncompressed fallback.
              let maxW = ocrUploadWidth > 0 ? ocrUploadWidth : naturalWidth || 0;
              let maxH = ocrUploadHeight > 0 ? ocrUploadHeight : naturalHeight || 0;

              lines.forEach((l: any) => {
                if (Array.isArray(l.Words)) {
                  l.Words.forEach((w: any) => {
                    const right = (Number(w.Left) || 0) + (Number(w.Width) || 0);
                    const bottom = (Number(w.Top) || 0) + (Number(w.Height) || 0);
                    if (right > maxW) maxW = right;
                    if (bottom > maxH) maxH = bottom;
                  });
                }
              });
              if (maxW <= 0) maxW = 1000;
              if (maxH <= 0) maxH = 1500;
              ocrImageWidth = maxW;
              ocrImageHeight = maxH;

              // Extract each line with normalized bounding coordinates
              for (const l of lines) {
                const lineText = (l.LineText || '').trim();
                if (!lineText) continue;

                let minLeft = 999999;
                let minTop = 999999;
                let maxRight = 0;
                let maxBottom = 0;
                let wordFontSum = 0;
                let wordCount = 0;

                if (Array.isArray(l.Words) && l.Words.length > 0) {
                  l.Words.forEach((w: any) => {
                    const left = Number(w.Left) || 0;
                    const top = Number(w.Top) || 0;
                    const width = Number(w.Width) || 0;
                    const height = Number(w.Height) || 0;
                    if (left < minLeft) minLeft = left;
                    if (top < minTop) minTop = top;
                    if (left + width > maxRight) maxRight = left + width;
                    if (top + height > maxBottom) maxBottom = top + height;
                    if (height > 0 && width > 0) {
                      wordFontSum += height > width * 1.35 ? width : height;
                      wordCount++;
                    }
                  });
                } else {
                  minLeft = Number(l.MinTop) || 0;
                  minTop = Number(l.MinTop) || 0;
                  maxRight = minLeft + 150;
                  maxBottom = minTop + (Number(l.MaxHeightFlat) || 30);
                }

                const lineWidth = Math.max(maxRight - minLeft, 10);
                const lineHeight = Math.max(maxBottom - minTop, 10);
                const isVertical = lineHeight > lineWidth * 1.35;
                const avgCharSize =
                  wordCount > 0 ? wordFontSum / wordCount : isVertical ? lineWidth : lineHeight;
                const fontRatio = Math.max(0.006, Math.min(0.2, (avgCharSize * 0.84) / maxH));

                rawLines.push({
                  text: lineText,
                  isVertical,
                  fontRatio,
                  box: {
                    xRatio: Math.max(0, Math.min(1, minLeft / maxW)),
                    yRatio: Math.max(0, Math.min(1, minTop / maxH)),
                    wRatio: Math.max(0.01, Math.min(1, lineWidth / maxW)),
                    hRatio: Math.max(0.01, Math.min(1, lineHeight / maxH)),
                  },
                });
              }

              if (rawLines.length > 0) {
                ocrSuccess = true;
                break;
              }
              emptySuccess = true;
              advanceLanguage = true;
            }
          } else {
            lastOcrError = 'OCR.space returned empty response';
            advanceLanguage = true;
          }
        }
      } catch (err: any) {
        if (signal?.aborted) return {lines: [], ocrEngine: 'ocrSpace', fallbackNotice};
        const status = err?.response?.status;
        lastOcrError = status
          ? `OCR.space HTTP ${status}`
          : err?.message || 'OCR.space request failed';
        const transient = !status || status === 429 || status >= 500;
        if (transient && transientRetries < 1 && requestCount < maxOcrRequests) {
          transientRetries++;
          await new Promise<void>(resolve => {
            const timer = setTimeout(resolve, 180);
            signal?.addEventListener('abort', () => {
              clearTimeout(timer);
              resolve();
            }, {once: true});
          });
          if (!signal?.aborted) {
            // Retry the same language once before moving on.
            requestCount--;
            continue;
          }
        }
        transientRetries = 0;
        if (status === 400 || status === 413) {
          advanceLanguage = true;
        }
      }

      if (advanceLanguage) {
        transientRetries = 0;
        langIndex++;
      }
    }

    if (!ocrSuccess && rawLines.length === 0 && !emptySuccess) {
      throw new Error(lastOcrError || 'Both ML Kit and OCR.space failed to scan page');
    }

    // OCR.space returns no colors: sample them natively from the same image
    // so the overlay mask/text still match the artwork.
    if (
      rawLines.length > 0 &&
      ocrModule &&
      typeof ocrModule.sampleBoxColors === 'function' &&
      rawLines.every(l => !l.bgColor)
    ) {
      try {
        const boxes = rawLines.map(l => ({...l.box}));
        const colors = await withTimeout(
          Promise.resolve(ocrModule.sampleBoxColors(source, reqHeaders, boxes)),
          3500,
          'Color sampling timed out',
        );
        if (Array.isArray(colors)) {
          rawLines.forEach((line, i) => {
            const sampled = colors[i];
            if (typeof sampled?.bgColor === 'string') line.bgColor = sampled.bgColor;
            if (typeof sampled?.textColor === 'string') line.textColor = sampled.textColor;
            const weight = parseFontWeight(sampled?.fontWeight);
            if (weight) line.fontWeight = weight;
          });
        }
      } catch {}
    }

    return {
      lines: rawLines,
      ocrEngine: 'ocrSpace',
      fallbackNotice,
      imageWidth: ocrImageWidth || undefined,
      imageHeight: ocrImageHeight || undefined,
    };
  }

  /**
   * Spatial Bubble Merger: Group adjacent vertical columns (Japanese RTL 縦書き)
   * and horizontal lines (Korean/Western) into unified bubbles before translating
   */
  public clusterLinesIntoSpeechBubbles(
    rawLines: RawLineBlock[],
    imageDimensions?: {width?: number; height?: number},
  ): RawLineBlock[] {
    if (rawLines.length <= 1) return rawLines;

    const n = rawLines.length;
    const parent = Array.from({length: n}, (_, i) => i);

    const find = (i: number): number => {
      if (parent[i] === i) return i;
      parent[i] = find(parent[i]);
      return parent[i];
    };

    const union = (i: number, j: number): void => {
      const rootI = find(i);
      const rootJ = find(j);
      if (rootI !== rootJ) {
        parent[rootI] = rootJ;
      }
    };

    // Work in common "fraction of image height" units so vertical and
    // horizontal gaps can be compared on tall webtoon strips as well as on
    // portrait manga pages (a fixed ratio of page height previously made the
    // vertical allowance huge on very tall images and merged separate bubbles).
    const width = Number(imageDimensions?.width) || 0;
    const height = Number(imageDimensions?.height) || 0;
    const aspect = width > 0 && height > 0 ? width / height : 0.7;
    const units = rawLines.map(line => {
      const x = (line.box.xRatio || 0) * aspect;
      const w = Math.max(1e-5, (line.box.wRatio || 0) * aspect);
      const y = line.box.yRatio || 0;
      const h = Math.max(1e-5, line.box.hRatio || 0);
      return {
        x,
        y,
        w,
        h,
        vertical: Boolean(line.isVertical) || h > w * 1.35,
      };
    });

    const isDarkHex = (hex?: string): boolean | null => {
      if (!hex || !hex.startsWith('#') || hex.length < 7) return null;
      const r = parseInt(hex.slice(1, 3), 16);
      const g = parseInt(hex.slice(3, 5), 16);
      const b = parseInt(hex.slice(5, 7), 16);
      if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
      return 0.299 * r + 0.587 * g + 0.114 * b <= 140;
    };

    const lineGlyphRatio = (index: number): number => {
      const explicit = rawLines[index].fontRatio;
      if (typeof explicit === 'number' && explicit > 0) return explicit;
      // Fall back to the box size in common units; a fixed 2% default was far
      // too large on tall webtoon strips and merged unrelated bubbles.
      const u = units[index];
      return Math.max(0.003, (u.vertical ? u.w : u.h) * 0.84);
    };

    const canMerge = (i: number, j: number, scale: number, maxSizeRatio = 1.6): boolean => {
      const fA = lineGlyphRatio(i);
      const fB = lineGlyphRatio(j);
      const sizeRatio = Math.max(fA, fB) / Math.max(Math.min(fA, fB), 0.001);
      if (sizeRatio > maxSizeRatio) return false;

      const darkA = isDarkHex(rawLines[i].bgColor);
      const darkB = isDarkHex(rawLines[j].bgColor);
      if (darkA !== null && darkB !== null && darkA !== darkB) return false;

      const a = units[i];
      const b = units[j];
      const gapX = Math.max(0, Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w));
      const gapY = Math.max(0, Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h));
      const glyph = Math.max(fA, fB, 0.004);

      if (a.vertical && b.vertical) {
        // Japanese vertical columns in one bubble: adjacent columns are close
        // horizontally and share roughly the same vertical span.
        const maxColW = Math.max(a.w, b.w);
        const maxH = Math.max(a.h, b.h);
        const minH = Math.min(a.h, b.h);
        const centerYA = a.y + a.h / 2;
        const centerYB = b.y + b.h / 2;
        const xOk = gapX <= Math.max(maxColW * 1.15, glyph * 0.9) * scale;
        const yOk =
          gapY <= Math.max(minH * 0.35, glyph * 0.6) * scale &&
          Math.abs(centerYA - centerYB) <= (maxH * 0.75 + glyph) * scale;
        return xOk && yOk;
      }

      if (!a.vertical && !b.vertical) {
        // Horizontal lines in one bubble: close vertically and horizontally
        // overlapping/centered/left-aligned. Side-by-side bubbles on the same
        // row fail the center-distance test.
        const maxW = Math.max(a.w, b.w);
        const maxH = Math.max(a.h, b.h);
        const centerXA = a.x + a.w / 2;
        const centerXB = b.x + b.w / 2;
        const yOk = gapY <= Math.max(maxH * 0.85, glyph * 1.2) * scale;
        const xOk =
          Math.abs(centerXA - centerXB) <= (maxW * 0.55 + glyph * 0.35) * scale;
        return xOk && yOk;
      }

      // Mixed orientation (short square kana next to vertical columns, etc.):
      // only merge when both gaps are tight relative to glyph size.
      const tightX = gapX <= Math.max(glyph * 1.0, Math.min(a.w, b.w) * 0.9) * scale;
      const tightY = gapY <= Math.max(glyph * 1.0, Math.min(a.h, b.h) * 0.9) * scale;
      return tightX && tightY;
    };

    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        if (canMerge(i, j, 1)) {
          union(i, j);
        }
      }
    }

    // Second pass: isolated short fragments (a single kana/word that OCR saw
    // separately due to a curved/slanted line break) attach to a nearby larger
    // cluster when they are within a slightly wider distance and match style.
    const compactLength = (text: string): number =>
      (text || '').replace(/[\s!-/:-@[-`{-~\u3000-\u303f\uff00-\uffef]/g, '').length;
    for (let i = 0; i < n; i++) {
      if (compactLength(rawLines[i].text) > 2) continue;
      const rootI = find(i);
      const clusterSizeI = parent.reduce((count, _, idx) => count + (find(idx) === rootI ? 1 : 0), 0);
      if (clusterSizeI !== 1) continue;
      for (let j = 0; j < n; j++) {
        if (i === j || find(i) === find(j)) continue;
        const rootJ = find(j);
        const clusterSizeJ = parent.reduce((count, _, idx) => count + (find(idx) === rootJ ? 1 : 0), 0);
        if (clusterSizeJ < 2 && compactLength(rawLines[j].text) <= 2) continue;
        if (canMerge(i, j, 1.35, 1.35)) {
          union(i, j);
          break;
        }
      }
    }

    // Group lines by root cluster
    const clusterMap = new Map<number, RawLineBlock[]>();
    for (let i = 0; i < n; i++) {
      const root = find(i);
      const list = clusterMap.get(root) || [];
      list.push(rawLines[i]);
      clusterMap.set(root, list);
    }

    const mergedBubbles: RawLineBlock[] = [];

    clusterMap.forEach(lines => {
      if (lines.length === 1) {
        mergedBubbles.push(lines[0]);
        return;
      }

      // Check if cluster is predominantly Japanese vertical text
      const hasJapanese = lines.some(l => /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff]/.test(l.text));
      const isVerticalLine = (line: RawLineBlock): boolean =>
        Boolean(line.isVertical) ||
        (line.box.hRatio || 0) > (line.box.wRatio || 0) * aspect * 1.35;
      const isPredominantlyVertical =
        lines.filter(isVerticalLine).length >= lines.length / 2;

      if (isPredominantlyVertical) {
        // Japanese Manga Vertical Reading Order: Right-to-Left columns, Top-to-Bottom
        lines.sort((a, b) => {
          const colDiff = b.box.xRatio - a.box.xRatio;
          if (Math.abs(colDiff) > 0.02) return colDiff; // right column first
          return a.box.yRatio - b.box.yRatio; // top to bottom
        });
      } else {
        // Horizontal reading order (Korean / Western / horizontal Japanese):
        // Top-to-Bottom, Left-to-Right
        lines.sort((a, b) => {
          const rowDiff = a.box.yRatio - b.box.yRatio;
          if (Math.abs(rowDiff) > 0.02) return rowDiff; // top line first
          return a.box.xRatio - b.box.xRatio; // left to right
        });
      }

      // Merge text with proper punctuation joining
      const joinedText = hasJapanese
        ? lines.map(l => l.text.trim()).join('')
        : lines.map(l => l.text.trim()).join(' ');

      // Compute tight bounding box matching original text area
      let minX = 1;
      let minY = 1;
      let maxX = 0;
      let maxY = 0;

      lines.forEach(l => {
        if (l.box.xRatio < minX) minX = l.box.xRatio;
        if (l.box.yRatio < minY) minY = l.box.yRatio;
        if (l.box.xRatio + l.box.wRatio > maxX) maxX = l.box.xRatio + l.box.wRatio;
        if (l.box.yRatio + l.box.hRatio > maxY) maxY = l.box.yRatio + l.box.hRatio;
      });

      const padX = 0.002;
      const padY = 0.002;
      const fontRatios = lines.map(l => l.fontRatio).filter((v): v is number => typeof v === 'number');
      const avgFontRatio =
        fontRatios.length > 0
          ? fontRatios.reduce((acc, v) => acc + v, 0) / fontRatios.length
          : undefined;
      const sampleLine = lines.find(l => l.bgColor && l.textColor);
      const weights = lines
        .map(l => l.fontWeight)
        .filter((w): w is BubbleFontWeight => Boolean(w));

      mergedBubbles.push({
        text: joinedText,
        isVertical: isPredominantlyVertical,
        fontRatio: avgFontRatio,
        fontWeight: normalizeWeight(weights),
        bgColor: sampleLine?.bgColor,
        textColor: sampleLine?.textColor,
        box: {
          xRatio: Math.max(0, minX - padX),
          yRatio: Math.max(0, minY - padY),
          wRatio: Math.min(1 - Math.max(0, minX - padX), maxX - minX + padX * 2),
          hRatio: Math.min(1 - Math.max(0, minY - padY), maxY - minY + padY * 2),
        },
      });
    });

    return mergedBubbles;
  }

  /**
   * Detect Romaji (Japanese written in Latin letters)
   */
  private isRomajiText(text: string): boolean {
    return isLikelyRomaji(text);
  }

  /**
   * Determine if a bubble contains non-English text that needs translation.
   * Natural English, numbers, punctuation and ambiguous names are skipped.
   */
  public shouldTranslateBubble(text: string, sourceLang?: string): boolean {
    return shouldTranslateText(text, sourceLang);
  }

  /**
   * Stage 2: Fast Multi-Language Translation Pipeline
   * - Natural English / punctuation / ambiguous names are skipped untouched.
   * - Romaji is converted to Japanese via Input Tools, then GTX -> clients5 -> MyMemory.
   * - Batched GTX is primary, with per-line fallbacks only for unresolved items.
   */
  public async translateBubblesUncensored(
    bubbles: RawLineBlock[],
    signal?: AbortSignal,
    sourceLangCode?: string,
  ): Promise<TranslationOutItem[]> {
    if (bubbles.length === 0) return [];

    const targetCode = toGoogleLangCode(settingsStorage.getTranslationTargetLang() || 'en');
    const configuredSource =
      sourceLangCode || settingsStorage.getTranslationSourceLang() || 'auto';
    const configuredSl = toGoogleLangCode(configuredSource);
    const selectedEngine = settingsStorage.getTranslationEngine();
    const out: TranslationOutItem[] = bubbles.map(b => ({
      text: (b.text || '').trim(),
      isRomaji: false,
      failed: false,
    }));

    const prepared: PreparedTranslationItem[] = [];
    const romajiItems: PreparedTranslationItem[] = [];
    for (let i = 0; i < bubbles.length; i++) {
      if (signal?.aborted) break;
      const original = (bubbles[i].text || '').trim();
      if (!original) {
        out[i] = {text: '', isRomaji: false, failed: false};
        continue;
      }
      const analysis = analyzeText(original, configuredSource);
      const isRomaji = analysis.isRomaji || isLikelyRomaji(original);
      const detectedCode = analysis.language
        ? toGoogleLangCode(analysis.language)
        : analysis.isEnglish
          ? 'en'
          : 'auto';
      const targetIsEnglish = targetCode === 'en';
      const alreadyTarget = !isRomaji && detectedCode !== 'auto' && detectedCode === targetCode;
      // Default mode (target English): only foreign/romaji lines are touched.
      // When the user picks another target language, English/unknown lines are
      // translated too unless they are already in that target language.
      const shouldInclude = targetIsEnglish
        ? analysis.needsTranslation || isRomaji
        : (analysis.needsTranslation || analysis.isEnglish || isRomaji) && !alreadyTarget;
      if (!shouldInclude) {
        out[i] = {
          text: original,
          detectedLang: analysis.isEnglish ? 'en' : analysis.language || undefined,
          isRomaji: false,
          failed: false,
        };
        continue;
      }

      let apiText = original;
      // A forced source setting helps ambiguous text (Han-only lines, OCR
      // hints), but must never force unambiguous English dialogue or a
      // clearly different non-Latin script through the wrong model.
      let sl: string;
      if (isRomaji) {
        sl = 'ja';
      } else if (configuredSl && configuredSl !== 'auto') {
        if (analysis.isEnglish) sl = 'en';
        else if (detectedCode !== 'auto' && analysis.script !== 'latin') sl = detectedCode;
        else sl = configuredSl;
      } else {
        sl = detectedCode !== 'auto' ? detectedCode : 'auto';
      }
      const contextBefore: string[] = [];
      for (let j = i - 1; j >= 0 && contextBefore.length < 2; j--) {
        const neighbor = (bubbles[j]?.text || '').trim();
        if (neighbor) contextBefore.unshift(neighbor);
      }
      const contextAfter: string[] = [];
      for (let j = i + 1; j < bubbles.length && contextAfter.length < 2; j++) {
        const neighbor = (bubbles[j]?.text || '').trim();
        if (neighbor) contextAfter.push(neighbor);
      }
      const item: PreparedTranslationItem = {
        index: i,
        original,
        apiText,
        sl: sl || 'auto',
        isRomaji,
        contextBefore,
        contextAfter,
      };
      prepared.push(item);
      if (isRomaji && selectedEngine !== 'customLlm') {
        romajiItems.push(item);
      }
    }

    // Convert romaji lines to Japanese in parallel (bounded) instead of one
    // serial Input Tools round-trip per bubble.
    if (romajiItems.length > 0 && !signal?.aborted) {
      const conversions = await mapWithConcurrency(
        romajiItems,
        4,
        item => this.convertRomajiToJapanese(item.original, signal),
      );
      const directTargetItems = new Set<PreparedTranslationItem>();
      romajiItems.forEach((item, idx) => {
        const converted = conversions[idx];
        if (converted) {
          item.apiText = converted;
          item.sl = 'ja';
          if (targetCode === 'ja') {
            out[item.index] = {
              text: converted,
              detectedLang: 'ja',
              isRomaji: true,
              engineUsed: 'googleGtx',
              failed: false,
            };
            directTargetItems.add(item);
          }
        } else {
          item.sl = 'ja';
        }
      });
      if (directTargetItems.size > 0) {
        for (let i = prepared.length - 1; i >= 0; i--) {
          if (directTargetItems.has(prepared[i])) prepared.splice(i, 1);
        }
      }
    }

    // Optional custom endpoint override (only when customLlm is selected).
    const customConfig = this.getCustomConfig();
    const effectiveEndpoint =
      customConfig.customEndpoint ||
      (selectedEngine === 'customLlm' ? settingsStorage.getCustomLlmUrl().trim() : '');
    const effectiveApiKey =
      customConfig.customApiKey || settingsStorage.getCustomLlmApiKey().trim();

    if (selectedEngine === 'customLlm' && prepared.length > 0) {
      if (effectiveEndpoint) {
        try {
          const customResult = await translateViaCustomEndpoint(
            prepared.map(item => item.apiText),
            {...customConfig, customEndpoint: effectiveEndpoint, customApiKey: effectiveApiKey},
            signal,
            targetCode,
            prepared.map(item => ({
              before: item.contextBefore,
              after: item.contextAfter,
            })),
          );
          if (customResult && customResult.length === prepared.length) {
            this.emitEngineState({translateEngine: 'customLlm'});
            prepared.forEach((item, idx) => {
              const translated = (customResult[idx] || '').trim();
              out[item.index] = {
                text: translated || item.original,
                detectedLang: undefined,
                isRomaji: item.isRomaji,
                engineUsed: 'customLlm',
                failed: !translated,
              };
            });
            return out;
          }
          this.emitEngineState({
            translateEngine: 'googleGtx',
            fallbackNotice: 'Custom LLM returned invalid response -> Switched to Google GTX',
          });
        } catch (err: any) {
          this.emitEngineState({
            translateEngine: 'googleGtx',
            fallbackNotice: `Custom LLM failed (${err?.message || 'error'}) -> Switched to Google GTX`,
          });
        }
      } else {
        this.emitEngineState({
          translateEngine: 'googleGtx',
          fallbackNotice: 'Custom LLM URL not configured -> Switched to Google GTX',
        });
      }
    }

    if (prepared.length === 0 || signal?.aborted) {
      return out;
    }

    const neuralResults = await this.translatePreparedItems(
      prepared,
      targetCode,
      signal,
    );
    prepared.forEach((item, idx) => {
      out[item.index] = neuralResults[idx];
    });
    return out;
  }

  /**
   * Convert a romaji line into Japanese (kana/kanji) through Google Input Tools.
   * Returns null when the conversion failed or produced no Japanese script.
   */
  private async convertRomajiToJapanese(
    text: string,
    signal?: AbortSignal,
  ): Promise<string | null> {
    const key = (text || '').trim();
    if (!key) return null;
    const cached = this.romajiCache.get(key);
    if (cached) {
      // Refresh insertion order for simple LRU eviction.
      this.romajiCache.delete(key);
      this.romajiCache.set(key, cached);
      return cached;
    }

    const words = getRomajiWords(key);
    if (words.length === 0) return null;

    try {
      const url = buildRomajiInputToolsUrl(words, 'ja');
      const data = await fetchJsonWithTimeout(url, {method: 'GET'}, 4500, signal);
      const candidates = data?.[1]?.[0]?.[1];
      if (!Array.isArray(candidates)) return null;
      for (const rawCandidate of candidates.slice(0, 4)) {
        const converted = applyRomajiCandidate(key, String(rawCandidate || ''));
        if (
          converted &&
          /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff]/.test(converted)
        ) {
          if (this.romajiCache.size >= ROMAJI_CACHE_LIMIT) {
            const oldest = this.romajiCache.keys().next().value;
            if (oldest) this.romajiCache.delete(oldest);
          }
          this.romajiCache.set(key, converted);
          return converted;
        }
      }
    } catch {}
    return null;
  }

  /**
   * Translate prepared (non-English) items. Batches GTX calls by source
   * language and falls back to per-line GTX -> clients5 -> MyMemory only for
   * lines that were not resolved by a batch.
   */
  private async translatePreparedItems(
    prepared: PreparedTranslationItem[],
    targetCode: string,
    signal?: AbortSignal,
  ): Promise<TranslationOutItem[]> {
    const results: TranslationOutItem[] = prepared.map(item => ({
      text: item.original,
      isRomaji: item.isRomaji,
      failed: true,
    }));
    if (prepared.length === 0 || signal?.aborted) return results;

    const chunks: Array<{sl: string; items: PreparedTranslationItem[]; chars: number}> = [];
    for (const item of prepared) {
      const apiLength = item.apiText.length;
      const current = chunks[chunks.length - 1];
      if (
        current &&
        current.sl === item.sl &&
        current.items.length < TRANSLATION_BATCH_SIZE &&
        current.chars + apiLength <= TRANSLATION_BATCH_MAX_CHARS
      ) {
        current.items.push(item);
        current.chars += apiLength;
      } else {
        chunks.push({sl: item.sl, items: [item], chars: apiLength});
      }
    }

    const unresolved: PreparedTranslationItem[] = [];
    for (let start = 0; start < chunks.length; start += TRANSLATION_CONCURRENCY) {
      if (signal?.aborted) break;
      const group = chunks.slice(start, start + TRANSLATION_CONCURRENCY);
      await Promise.all(
        group.map(async chunk => {
          if (chunk.items.length <= 1) {
            unresolved.push(...chunk.items);
            return;
          }
          const lines = chunk.items.map(item =>
            item.apiText.replace(/[\r\n]+/g, ' ').trim(),
          );
          const gtx = await translateSingleGtx(
            lines.join('\n'),
            chunk.sl,
            targetCode,
            signal,
          );
          if (!gtx) {
            unresolved.push(...chunk.items);
            return;
          }
          const split = gtx.text.split(/\r?\n/).map(line => line.trim());
          if (split.length !== chunk.items.length || split.some(line => !line)) {
            unresolved.push(...chunk.items);
            return;
          }
          chunk.items.forEach((item, idx) => {
            const localIndex = prepared.indexOf(item);
            if (localIndex >= 0) {
              results[localIndex] = {
                text: split[idx],
                detectedLang: gtx.detectedLang,
                isRomaji: item.isRomaji,
                engineUsed: 'googleGtx',
                failed: false,
              };
            }
          });
        }),
      );
    }

    if (unresolved.length === 0 || signal?.aborted) return results;
    unresolved.sort((a, b) => prepared.indexOf(a) - prepared.indexOf(b));

    let fallbackNoticeEmitted = false;

    // Fast batched fallback through the clients5 mirror. A single request can
    // translate several unresolved lines without newline-split ambiguity,
    // instead of paying one timeout per bubble when GTX is throttled.
    const unresolvedChunks: Array<{
      sl: string;
      items: PreparedTranslationItem[];
      chars: number;
    }> = [];
    for (const item of unresolved) {
      const apiLength = item.apiText.length;
      const current = unresolvedChunks[unresolvedChunks.length - 1];
      if (
        current &&
        current.sl === item.sl &&
        current.items.length < TRANSLATION_BATCH_SIZE &&
        current.chars + apiLength <= TRANSLATION_BATCH_MAX_CHARS
      ) {
        current.items.push(item);
        current.chars += apiLength;
      } else {
        unresolvedChunks.push({sl: item.sl, items: [item], chars: apiLength});
      }
    }
    const batchResolved = new Set<PreparedTranslationItem>();
    for (let start = 0; start < unresolvedChunks.length; start += TRANSLATION_CONCURRENCY) {
      if (signal?.aborted) break;
      const group = unresolvedChunks.slice(start, start + TRANSLATION_CONCURRENCY);
      await Promise.all(
        group.map(async chunk => {
          if (chunk.items.length <= 1) return;
          const lines = chunk.items.map(item =>
            item.apiText.replace(/[\r\n]+/g, ' ').trim(),
          );
          const batch = await translateBatchClients5(lines, chunk.sl, targetCode, signal);
          if (!batch || batch.length !== chunk.items.length) return;
          chunk.items.forEach((item, idx) => {
            const localIndex = prepared.indexOf(item);
            const translated = (batch[idx] || '').trim();
            if (localIndex < 0 || !translated) return;
            if (!fallbackNoticeEmitted) {
              fallbackNoticeEmitted = true;
              this.emitEngineState({
                translateEngine: 'googleGtx',
                fallbackNotice: 'Google GTX throttled -> Switched to Google Chrome Mirror',
              });
            }
            results[localIndex] = {
              text: translated,
              isRomaji: item.isRomaji,
              engineUsed: 'googleGtx',
              failed: false,
            };
            batchResolved.add(item);
          });
        }),
      );
    }

    const remaining = unresolved.filter(item => !batchResolved.has(item));
    for (let start = 0; start < remaining.length; start += TRANSLATION_CONCURRENCY) {
      if (signal?.aborted) break;
      const slice = remaining.slice(start, start + TRANSLATION_CONCURRENCY);
      await Promise.all(
        slice.map(async item => {
          const localIndex = prepared.indexOf(item);
          if (localIndex < 0) return;

          const gtxSingle = await translateSingleGtx(
            item.apiText,
            item.sl,
            targetCode,
            signal,
          );
          if (gtxSingle) {
            let text = gtxSingle.text;
            // A converted romaji line that came back unchanged needs the
            // other providers (GTX sometimes mirrors short kana lines).
            if (item.isRomaji && text.trim() === item.apiText.trim()) {
              const c5 = await translateSingleClients5(
                item.apiText,
                item.sl,
                targetCode,
                signal,
              );
              if (c5 && c5.trim() !== item.apiText.trim()) {
                text = c5;
              } else {
                const mm = await translateSingleMyMemory(
                  item.apiText,
                  item.sl,
                  targetCode,
                  signal,
                );
                if (mm) text = mm;
              }
            }
            results[localIndex] = {
              text: text.trim() || item.original,
              detectedLang: gtxSingle.detectedLang,
              isRomaji: item.isRomaji,
              engineUsed: 'googleGtx',
              failed: false,
            };
            return;
          }
          if (signal?.aborted) return;

          const c5 = await translateSingleClients5(
            item.apiText,
            item.sl,
            targetCode,
            signal,
          );
          if (c5) {
            if (!fallbackNoticeEmitted) {
              fallbackNoticeEmitted = true;
              this.emitEngineState({
                translateEngine: 'googleGtx',
                fallbackNotice: 'Google GTX throttled -> Switched to Google Chrome Mirror',
              });
            }
            results[localIndex] = {
              text: c5,
              isRomaji: item.isRomaji,
              engineUsed: 'googleGtx',
              failed: false,
            };
            return;
          }
          if (signal?.aborted) return;

          const mm = await translateSingleMyMemory(
            item.apiText,
            item.sl,
            targetCode,
            signal,
          );
          if (mm) {
            if (!fallbackNoticeEmitted) {
              fallbackNoticeEmitted = true;
              this.emitEngineState({
                translateEngine: 'lingva',
                fallbackNotice: 'Google GTX unavailable -> Switched to MyMemory fallback',
              });
            }
            results[localIndex] = {
              text: mm,
              isRomaji: item.isRomaji,
              engineUsed: 'lingva',
              failed: false,
            };
          }
        }),
      );
    }

    return results;
  }

  /**
   * Stage 3: Master Translation Job for a Page
   * Deduplicates in-flight jobs so scrolling/page-list updates never abort & restart work,
   * never caches OCR/network failures as 'empty', and emits full engine/fallback telemetry.
   */
  public async translatePage(
    chapterId: string,
    pageIndex: number,
    imageUrl: string,
    naturalWidth?: number,
    naturalHeight?: number,
    languageHint: 'auto' | 'jpn' | 'kor' | 'chs' | 'eng' | 'spa' | 'fre' | 'ger' | 'rus' | 'por' | 'ita' = 'auto',
    headers?: Record<string, string>,
  ): Promise<PageTranslationResult> {
    // 1. Instant MMKV cache check (0ms)
    const cached = this.getCachedPageTranslation(chapterId, pageIndex, imageUrl);
    if (cached && cached.status !== 'error') {
      return cached;
    }

    // 2. Join existing in-flight job for this page instead of aborting & restarting it
    const jobKey = `${chapterId}_${pageIndex}${imageUrl ? `_${hashString(imageUrl)}` : ''}`;
    const existingJob = this.activeJobs.get(jobKey);
    if (existingJob) {
      return existingJob;
    }

    const controller = new AbortController();
    this.activeControllers.set(jobKey, controller);
    this.activeJobInfo.set(jobKey, {chapterId, pageIndex, stage: 'ocr'});

    const jobPromise = this.runPageTranslationJob(
      jobKey,
      controller,
      chapterId,
      pageIndex,
      imageUrl,
      naturalWidth,
      naturalHeight,
      languageHint,
      headers,
    );
    this.activeJobs.set(jobKey, jobPromise);

    this.emitEngineState({
      status: 'translating',
      currentPageIndex: pageIndex,
      currentStage: 'ocr',
      errorMessage: undefined,
    });

    return jobPromise;
  }

  private async runPageTranslationJob(
    jobKey: string,
    controller: AbortController,
    chapterId: string,
    pageIndex: number,
    imageUrl: string,
    naturalWidth?: number,
    naturalHeight?: number,
    languageHint: 'auto' | 'jpn' | 'kor' | 'chs' | 'eng' | 'spa' | 'fre' | 'ger' | 'rus' | 'por' | 'ita' = 'auto',
    headers?: Record<string, string>,
  ): Promise<PageTranslationResult> {
    const startMs = Date.now();
    let result: PageTranslationResult | null = null;
    try {
      // Let an in-progress scroll gesture settle briefly, but never stall OCR
      // for 300ms on every single page. Native OCR runs off the UI thread.
      await new Promise<void>(resolve => {
        let done = false;
        const finish = () => {
          if (!done) {
            done = true;
            resolve();
          }
        };
        const timer = setTimeout(finish, INTERACTION_DELAY_CAP_MS);
        InteractionManager.runAfterInteractions(() => {
          clearTimeout(timer);
          finish();
        });
      });

      if (controller.signal.aborted) {
        throw new Error('Translation aborted by user navigation');
      }

      // Stage 1: OCR + color sampling
      const configuredHint = languageHint;
      let effectiveHint: typeof languageHint = languageHint;
      if (configuredHint === 'auto') {
        const learned = this.chapterScriptHints.get(chapterId);
        if (learned) effectiveHint = learned;
      }
      const ocrMeta = await this.extractOcrWithMeta(
        imageUrl,
        naturalWidth,
        naturalHeight,
        effectiveHint,
        controller.signal,
        headers,
      );

      if (controller.signal.aborted) {
        throw new Error('Translation aborted');
      }

      if (configuredHint === 'auto') {
        if (ocrMeta.lines.length > 0 && ocrMeta.scriptUsed) {
          if (this.chapterScriptHints.size >= 64) {
            const oldest = this.chapterScriptHints.keys().next().value;
            if (oldest !== undefined) this.chapterScriptHints.delete(oldest);
          }
          this.chapterScriptHints.set(chapterId, ocrMeta.scriptUsed);
        } else if (ocrMeta.lines.length === 0) {
          // An empty pass could mean the remembered script hint was wrong;
          // drop it so the next page falls back to full auto detection.
          this.chapterScriptHints.delete(chapterId);
        }
      }

      if (ocrMeta.lines.length === 0) {
        const elapsedMs = Date.now() - startMs;
        // A zero-line OCR result may be a recognition failure, not a blank
        // page. Do not cache it; the next visit/retry gets a fresh OCR pass.
        result = {
          chapterId,
          pageIndex,
          imageUrl,
          bubbles: [],
          timestamp: Date.now(),
          status: 'empty',
          ocrEngine: ocrMeta.ocrEngine,
          fallbackNotice: ocrMeta.fallbackNotice,
          elapsedMs,
          sourceLang: settingsStorage.getTranslationSourceLang(),
          targetLang: toGoogleLangCode(settingsStorage.getTranslationTargetLang() || 'en'),
        };
      } else {
        const configuredSource = settingsStorage.getTranslationSourceLang();
        const targetCode = toGoogleLangCode(settingsStorage.getTranslationTargetLang() || 'en');
        const clusteredBubbles = this.clusterLinesIntoSpeechBubbles(ocrMeta.lines, {
          width: naturalWidth || ocrMeta.imageWidth,
          height: naturalHeight || ocrMeta.imageHeight,
        });
        // Filter out pure English bubbles before translating (bilingual/trilingual safe).
        // If the target language is not English, English lines are translated too
        // unless a line is already written in the target language.
        const foreignBubbles = clusteredBubbles.filter(b => {
          const analysis = analyzeText(b.text, configuredSource);
          if (targetCode === 'en') return analysis.needsTranslation;
          const detectedCode = analysis.language
            ? toGoogleLangCode(analysis.language)
            : analysis.isEnglish
              ? 'en'
              : 'auto';
          if (detectedCode !== 'auto' && detectedCode === targetCode) return false;
          return analysis.needsTranslation || analysis.isEnglish || analysis.isRomaji;
        });

        if (foreignBubbles.length === 0) {
          const elapsedMs = Date.now() - startMs;
          const emptyResult: PageTranslationResult = {
            chapterId,
            pageIndex,
            imageUrl,
            bubbles: [],
            timestamp: Date.now(),
            status: 'empty',
            ocrEngine: ocrMeta.ocrEngine,
            fallbackNotice: ocrMeta.fallbackNotice,
            elapsedMs,
            sourceLang: configuredSource,
            targetLang: toGoogleLangCode(settingsStorage.getTranslationTargetLang() || 'en'),
          };
          // OCR found text, but every line is already in the target language
          // (or is non-translatable SFX); this is a stable, cacheable result.
          this.savePageTranslation(emptyResult);
          result = emptyResult;
        } else {
          // Stage 2: Fast Multi-Language Translation Pipeline
          this.updateJobStage(jobKey, 'translating');
          const translatedItems = await this.translateBubblesUncensored(
            foreignBubbles,
            controller.signal,
            configuredSource,
          );

          if (controller.signal.aborted) {
            throw new Error('Translation aborted');
          }

          const bubbles: TranslatedBubble[] = [];
          let failedCount = 0;
          let usedTranslateEngine: PageTranslationResult['translateEngine'] = 'googleGtx';

      foreignBubbles.forEach((raw, idx) => {
        const item = translatedItems[idx];
        if (item?.failed) {
          failedCount++;
          return;
        }
        if (item?.engineUsed) {
          usedTranslateEngine = item.engineUsed;
        }
        const translated = (item?.text || '').trim();
        if (!translated) return;
        // Skip if GTX detected English in auto mode (and not Romaji) or text didn't change at all.
        // When the user explicitly targets a non-English language, English
        // lines are expected to be translated and must not be filtered out.
        const targetIsEnglish =
          toGoogleLangCode(settingsStorage.getTranslationTargetLang() || 'en') === 'en';
        if (
          targetIsEnglish &&
          configuredSource === 'auto' &&
          item?.detectedLang === 'en' &&
          !item?.isRomaji
        ) {
          return;
        }
        if (translated.toLowerCase() === raw.text.trim().toLowerCase()) return;

        bubbles.push({
          id: `bubble_${pageIndex}_${idx}`,
          originalText: raw.text,
          translatedText: translated,
          box: raw.box,
          isVertical: raw.isVertical,
          fontRatio: raw.fontRatio,
          bgColor: raw.bgColor,
          textColor: raw.textColor,
          fontWeight: raw.fontWeight,
        });
      });

          // If ALL foreign bubbles failed due to translation API errors, DO NOT cache 'empty'!
          if (bubbles.length === 0 && failedCount > 0 && failedCount === foreignBubbles.length) {
            throw new Error('All translation APIs failed or timed out');
          }

          const elapsedMs = Date.now() - startMs;
          const finalResult: PageTranslationResult = {
            chapterId,
            pageIndex,
            imageUrl,
            bubbles,
            timestamp: Date.now(),
            status: bubbles.length > 0 ? 'translated' : 'empty',
            ocrEngine: ocrMeta.ocrEngine,
            translateEngine: usedTranslateEngine,
            fallbackNotice: ocrMeta.fallbackNotice,
            elapsedMs,
            sourceLang: configuredSource,
            targetLang: toGoogleLangCode(settingsStorage.getTranslationTargetLang() || 'en'),
          };

          // Stage 3: Cache valid result in MMKV for 0ms future visits. A page
          // with any failed bubble is returned to the UI but not cached, so the
          // missing bubbles are retried on the next visit instead of staying
          // permanently absent.
          if (failedCount === 0 && (bubbles.length > 0 || ocrMeta.lines.length > 0)) {
            this.savePageTranslation(finalResult);
          }
          result = finalResult;
        }
      }
    } catch (error: any) {
      const elapsedMs = Date.now() - startMs;
      if (controller.signal.aborted) {
        result = {
          chapterId,
          pageIndex,
          imageUrl,
          bubbles: [],
          timestamp: Date.now(),
          status: 'empty',
          elapsedMs,
          aborted: true,
        };
      } else {
        const msg = error?.message || 'Translation failed';
        result = {
          chapterId,
          pageIndex,
          imageUrl,
          bubbles: [],
          timestamp: Date.now(),
          status: 'error',
          errorMessage: msg,
          elapsedMs,
        };
      }
    } finally {
      const finalResult = result;
      const ownsJob = this.activeControllers.get(jobKey) === controller;
      if (ownsJob) {
        this.activeControllers.delete(jobKey);
        this.activeJobs.delete(jobKey);
        this.activeJobInfo.delete(jobKey);
      }

      if (ownsJob && finalResult) {
        const remaining = this.activeJobs.size;
        if (controller.signal.aborted) {
          // Cancellation state is emitted by abortJobs(); this branch only
          // handles a direct abort and must never report 'translated'.
          this.emitEngineState({
            status: remaining > 0 ? 'translating' : 'idle',
            currentPageIndex: remaining > 0 ? this.engineState.currentPageIndex : undefined,
            currentStage: remaining > 0 ? this.engineState.currentStage : undefined,
            ...(remaining === 0 ? {errorMessage: undefined} : {}),
          });
        } else if (finalResult.status === 'error') {
          this.emitEngineState({
            status: remaining > 0 ? 'translating' : 'error',
            currentPageIndex: remaining > 0 ? this.engineState.currentPageIndex : pageIndex,
            currentStage: remaining > 0 ? this.engineState.currentStage : undefined,
            errorMessage: finalResult.errorMessage || 'Translation failed',
            lastElapsedMs: finalResult.elapsedMs ?? Date.now() - startMs,
          });
        } else {
          this.emitEngineState({
            status: remaining > 0 ? 'translating' : 'translated',
            currentPageIndex: remaining > 0 ? this.engineState.currentPageIndex : pageIndex,
            currentStage: remaining > 0 ? this.engineState.currentStage : undefined,
            ocrEngine: finalResult.ocrEngine,
            translateEngine: finalResult.translateEngine,
            fallbackNotice: finalResult.fallbackNotice,
            lastElapsedMs: finalResult.elapsedMs ?? Date.now() - startMs,
            errorMessage: remaining > 0 ? this.engineState.errorMessage : undefined,
          });
        }
      }
    }
    return result as PageTranslationResult;
  }
}

export const mangaTranslatorEngine = new MangaTranslatorEngine();
