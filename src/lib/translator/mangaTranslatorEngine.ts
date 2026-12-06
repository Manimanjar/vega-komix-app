import {InteractionManager, NativeModules} from 'react-native';
import axios from 'axios';
import {Buffer} from 'buffer';
import * as RNFS from '@dr.pogodin/react-native-fs';
import {Image as ExpoImage} from 'expo-image';
import {MMKV} from '../Mmkv';
import {autoDomainResolver} from '../network/autoDomainResolver';
import {resolvePageHeaders} from '../../components/reader/usePagePreloader';
import {settingsStorage} from '../storage';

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
}

export interface PageTranslationResult {
  chapterId: string;
  pageIndex: number;
  bubbles: TranslatedBubble[];
  timestamp: number;
  status: 'cached' | 'translated' | 'empty' | 'error';
  ocrEngine?: 'mlKit' | 'ocrSpace' | 'cache';
  translateEngine?: 'googleGtx' | 'lingva' | 'pollinations' | 'customLlm' | 'cache';
  fallbackNotice?: string;
  elapsedMs?: number;
  errorMessage?: string;
}

export type TranslationStatus = 'idle' | 'translating' | 'translated' | 'error';

export interface TranslationEngineState {
  status: TranslationStatus;
  activeCount: number;
  currentPageIndex?: number;
  ocrEngine?: 'mlKit' | 'ocrSpace' | 'cache';
  translateEngine?: 'googleGtx' | 'lingva' | 'pollinations' | 'customLlm' | 'cache';
  fallbackNotice?: string;
  errorMessage?: string;
  lastElapsedMs?: number;
}

export interface TranslatorCustomConfig {
  customEndpoint?: string;
  customApiKey?: string;
  customModel?: string;
}

// Built-in rotating OCR.space public key pool
const OCR_SPACE_KEYS = [
  'K88876435688957',
  'K87899142388957',
  'helloworld',
  'K86375628888957',
  'K82362548888957',
  'K85869389888957',
  'K8922849888957',
];

const LINGVA_MIRRORS = [
  'https://lingva.ml',
  'https://translate.plausibility.cloud',
  'https://lingva.lunar.icu',
];

const TRANSLATOR_CONFIG_KEY = 'vega-komix-custom-translator-config';
const TRANSLATION_CACHE_PREFIX = 'translation_cache_v3_';
const TITLE_CACHE_PREFIX = 'translation_title_';
const MAX_TITLE_CACHE_ENTRIES = 500;
const MAX_CONCURRENT_TITLE_TRANSLATIONS = 3;

export interface TitleTranslationResult {
  original: string;
  translated: string;
  status: 'cached' | 'translated' | 'unchanged' | 'error';
  timestamp: number;
}

class MangaTranslatorEngine {
  private activeControllers = new Map<string, AbortController>();
  private activeJobs = new Map<string, Promise<PageTranslationResult>>();
  private titleJobs = new Map<string, Promise<TitleTranslationResult>>();
  private activeTitleTranslations = 0;
  private titleQueue: Array<() => void> = [];
  private keyIndex = 0;
  private statusListeners = new Set<(status: TranslationStatus, pageIndex?: number) => void>();
  private engineStateListeners = new Set<(state: TranslationEngineState) => void>();
  private currentStatus: TranslationStatus = 'idle';
  private engineState: TranslationEngineState = {
    status: 'idle',
    activeCount: 0,
  };

  /**
   * Get next rotating OCR.space API key
   */
  private getNextOcrKey(): string {
    const key = OCR_SPACE_KEYS[this.keyIndex % OCR_SPACE_KEYS.length];
    this.keyIndex++;
    return key;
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
  private getCacheKey(chapterId: string, pageIndex: number): string {
    const cleanId = encodeURIComponent(chapterId || 'unknown');
    return `${TRANSLATION_CACHE_PREFIX}${cleanId}_${pageIndex}`;
  }

  /**
   * Retrieve cached translation from MMKV (0ms instant return)
   */
  public getCachedPageTranslation(chapterId: string, pageIndex: number): PageTranslationResult | null {
    try {
      const key = this.getCacheKey(chapterId, pageIndex);
      const cached = MMKV.getString(key);
      if (cached) {
        const parsed = JSON.parse(cached) as PageTranslationResult;
        return parsed;
      }
    } catch {}
    return null;
  }

  /**
   * Save page translation into MMKV
   */
  public savePageTranslation(result: PageTranslationResult): void {
    try {
      const key = this.getCacheKey(result.chapterId, result.pageIndex);
      MMKV.setString(key, JSON.stringify(result));
    } catch {}
  }

  /**
   * Clear cached translation for a specific page
   */
  public clearPageTranslation(chapterId: string, pageIndex: number): void {
    try {
      const key = this.getCacheKey(chapterId, pageIndex);
      MMKV.removeItem(key);
    } catch {}
  }

  /**
   * Wipe all cached translations from MMKV storage
   */
  public async clearAllTranslationCache(): Promise<number> {
    let clearedCount = 0;
    try {
      const allKeys: string[] = (await (MMKV as any).indexer?.getKeys()) || [];
      for (const key of allKeys) {
        if (key && key.startsWith(TRANSLATION_CACHE_PREFIX)) {
          MMKV.removeItem(key);
          clearedCount++;
        }
      }
    } catch {}
    return clearedCount;
  }

  /**
   * Cancel in-flight translation for a specific page
   */
  public cancelPageTranslation(chapterId: string, pageIndex: number): void {
    const jobKey = `${chapterId}_${pageIndex}`;
    const controller = this.activeControllers.get(jobKey);
    if (controller) {
      controller.abort();
      this.activeControllers.delete(jobKey);
    }
    this.activeJobs.delete(jobKey);
  }

  /**
   * Cancel all in-flight translations for a chapter (e.g. chapter switch / unmount)
   */
  public cancelChapterTranslations(chapterId?: string): void {
    for (const [jobKey, controller] of this.activeControllers.entries()) {
      if (!chapterId || jobKey.startsWith(`${chapterId}_`)) {
        controller.abort();
        this.activeControllers.delete(jobKey);
        this.activeJobs.delete(jobKey);
      }
    }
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
   * uncensored pipeline as page bubbles (custom endpoint -> Pollinations AI
   * -> Google GTX / Lingva). The AI branch is required, not optional:
   * romaji titles (English letters, non-English meaning) come back
   * unchanged from GTX, but the AI branch translates them by meaning.
   * Results are cached by title string, in-flight duplicates share one
   * request, and at most 3 title translations run at once so a screen of
   * cards cannot fire one request per card.
   */
  public getCachedTitleTranslation(text: string): TitleTranslationResult | null {
    const key = this.getTitleCacheKey(text);
    if (!key) return null;
    try {
      const cached = MMKV.getString(key);
      if (cached) return JSON.parse(cached) as TitleTranslationResult;
    } catch {}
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
    const existing = this.titleJobs.get(original);
    if (existing) return existing;

    const job = this.runTitleTranslation(original, signal);
    this.titleJobs.set(original, job);
    try {
      return await job;
    } finally {
      this.titleJobs.delete(original);
    }
  }

  private async runTitleTranslation(
    original: string,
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
        // returns the input text on abort, which looks identical.
        if (signal?.aborted) {
          return {original, translated: original, status: 'error', timestamp: Date.now()};
        }
        const translated = (results?.[0]?.text || '').trim() || original;
        const changed = translated.toLowerCase() !== original.toLowerCase();
        const result: TitleTranslationResult = {
          original,
          translated,
          status: changed ? 'translated' : 'unchanged',
          timestamp: Date.now(),
        };
        this.saveTitleTranslation(result);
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
    return `${TITLE_CACHE_PREFIX}${encodeURIComponent(clean)}`;
  }

  private saveTitleTranslation(result: TitleTranslationResult): void {
    const key = this.getTitleCacheKey(result.original);
    if (!key) return;
    try {
      MMKV.setString(key, JSON.stringify(result));
      this.evictOldTitleTranslations();
    } catch {}
  }

  private evictOldTitleTranslations(): void {
    try {
      const allKeys: string[] = (MMKV as any).indexer?.getKeys() || [];
      const titleKeys = allKeys.filter(k => k && k.startsWith(TITLE_CACHE_PREFIX));
      if (titleKeys.length <= MAX_TITLE_CACHE_ENTRIES) return;
      const entries = titleKeys
        .map(k => {
          try {
            const parsed = JSON.parse(MMKV.getString(k) || '') as TitleTranslationResult;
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
  private async tryNativeMlKitOcr(
    cleanUrl: string,
    languageHint: string,
    headers?: Record<string, string>,
  ): Promise<{lines: RawLineBlock[]; succeeded: boolean; errorReason?: string}> {
    const ocrModule = (NativeModules as any)?.VegaMangaOcr;
    if (!ocrModule || typeof ocrModule.recognizeTextAndColors !== 'function') {
      return {lines: [], succeeded: false, errorReason: 'ML Kit native module unavailable'};
    }

    try {
      const {source, reqHeaders} = await this.resolveOcrSource(cleanUrl, headers);
      const res = await ocrModule.recognizeTextAndColors(source, languageHint, reqHeaders);
      const imgW = Number(res?.width) || 0;
      const imgH = Number(res?.height) || 0;
      const lines = Array.isArray(res?.lines) ? res.lines : [];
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
        const fontRatio = Math.max(0.008, Math.min(0.08, charDim / imgH));

        rawLines.push({
          text,
          isVertical,
          fontRatio,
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

      return {lines: rawLines, succeeded: true};
    } catch (err: any) {
      return {
        lines: [],
        succeeded: false,
        errorReason: err?.message || 'ML Kit OCR failed',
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
  ): Promise<{lines: RawLineBlock[]; ocrEngine: 'mlKit' | 'ocrSpace'; fallbackNotice?: string}> {
    if (!imageUrl) return {lines: [], ocrEngine: 'mlKit'};

    const cleanUrl = autoDomainResolver.rewriteUrlWithResolvedDomain(imageUrl);
    const selectedEngine = settingsStorage.getTranslationEngine();
    let fallbackNotice: string | undefined;

    // 1. Primary: On-device ML Kit OCR + color sampling (unless legacy OCR.space is forced or script is Cyrillic)
    if (selectedEngine !== 'ocrSpaceAuto' && languageHint !== 'rus') {
      const mlRes = await this.tryNativeMlKitOcr(cleanUrl, languageHint, headers);
      if (signal?.aborted) return {lines: [], ocrEngine: 'mlKit'};
      if (mlRes.succeeded) {
        return {lines: mlRes.lines, ocrEngine: 'mlKit'};
      }
      fallbackNotice = `ML Kit failed (${mlRes.errorReason || 'unavailable'}) -> Switched to Cloud OCR.space`;
      this.emitEngineState({ocrEngine: 'ocrSpace', fallbackNotice});
    }

    // 2. Fallback: Cloud OCR.space (for Cyrillic/unsupported scripts, legacy mode, or ML Kit failure)
    const {source, reqHeaders} = await this.resolveOcrSource(cleanUrl, headers);

    let base64Payload = '';
    const ocrModule = (NativeModules as any)?.VegaMangaOcr;
    if (ocrModule && typeof ocrModule.compressImageForOcr === 'function') {
      try {
        base64Payload = await ocrModule.compressImageForOcr(source, reqHeaders, 850000);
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

    // Multi-provider Zero-Key OCR pipeline via OCR.space API
    const rawLines: RawLineBlock[] = [];
    let ocrSuccess = false;
    let lastOcrError = '';

    for (let attempt = 0; attempt < 2; attempt++) {
      if (signal?.aborted) return {lines: [], ocrEngine: 'ocrSpace', fallbackNotice};
      const apiKey = this.getNextOcrKey();
      const attemptLang =
        languageHint === 'auto'
          ? attempt === 0
            ? 'jpn'
            : 'eng'
          : attempt === 1
          ? 'eng'
          : languageHint;

      try {
        const formData = new URLSearchParams();
        formData.append('apikey', apiKey);
        formData.append('base64Image', `data:image/jpeg;base64,${base64Payload}`);
        formData.append('language', attemptLang);
        formData.append('isOverlayRequired', 'true');
        formData.append('OCREngine', '2');
        formData.append('scale', attempt === 0 ? 'false' : 'true');
        if (attempt > 0) {
          formData.append('detectOrientation', 'true');
        }

        const ocrRes = await axios.post('https://api.ocr.space/parse/image', formData.toString(), {
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          timeout: 6000,
          signal,
        });

        if (ocrRes.data?.IsErroredOnProcessing) {
          const errMsg = Array.isArray(ocrRes.data?.ErrorMessage)
            ? ocrRes.data.ErrorMessage.join('; ')
            : String(ocrRes.data?.ErrorMessage || 'OCR.space processing error');
          lastOcrError = errMsg;
          continue;
        }

        const parsedResults = ocrRes.data?.ParsedResults;
        if (Array.isArray(parsedResults) && parsedResults.length > 0) {
          const lines = parsedResults[0]?.TextOverlay?.Lines;
          if (Array.isArray(lines)) {
            if (lines.length === 0) {
              // Valid OCR response with 0 text lines (art-only page)
              ocrSuccess = true;
              break;
            }
            // Find coordinate space bounds to normalize ratios
            let maxW = naturalWidth || 1000;
            let maxH = naturalHeight || 1500;

            lines.forEach((l: any) => {
              if (Array.isArray(l.Words)) {
                l.Words.forEach((w: any) => {
                  if (w.Left + w.Width > maxW) maxW = w.Left + w.Width;
                  if (w.Top + w.Height > maxH) maxH = w.Top + w.Height;
                });
              }
            });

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
              const fontRatio = Math.max(0.008, Math.min(0.08, avgCharSize / maxH));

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

            ocrSuccess = true;
            break;
          }
        } else {
          lastOcrError = 'OCR.space returned empty response';
        }
      } catch (err: any) {
        if (signal?.aborted) return {lines: [], ocrEngine: 'ocrSpace', fallbackNotice};
        lastOcrError = err?.message || 'OCR.space request failed';
      }
    }

    if (!ocrSuccess && rawLines.length === 0) {
      throw new Error(lastOcrError || 'Both ML Kit and OCR.space failed to scan page');
    }

    return {lines: rawLines, ocrEngine: 'ocrSpace', fallbackNotice};
  }

  /**
   * Spatial Bubble Merger: Group adjacent vertical columns (Japanese RTL 縦書き)
   * and horizontal lines (Korean/Western) into unified bubbles before translating
   */
  public clusterLinesIntoSpeechBubbles(rawLines: RawLineBlock[]): RawLineBlock[] {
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

    // Tighten proximity thresholds (3.2% horizontal, 3.8% vertical) and keep
    // different font sizes (e.g. SFX vs dialogue) separate.
    const thresholdX = 0.032;
    const thresholdY = 0.038;

    const isDarkHex = (hex?: string): boolean | null => {
      if (!hex || !hex.startsWith('#') || hex.length < 7) return null;
      const r = parseInt(hex.slice(1, 3), 16);
      const g = parseInt(hex.slice(3, 5), 16);
      const b = parseInt(hex.slice(5, 7), 16);
      if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
      return 0.299 * r + 0.587 * g + 0.114 * b <= 140;
    };

    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const bA = rawLines[i].box;
        const bB = rawLines[j].box;

        const fA = rawLines[i].fontRatio || 0.02;
        const fB = rawLines[j].fontRatio || 0.02;
        const sizeRatio = Math.max(fA, fB) / Math.max(Math.min(fA, fB), 0.001);
        if (sizeRatio > 1.6) continue;

        const darkA = isDarkHex(rawLines[i].bgColor);
        const darkB = isDarkHex(rawLines[j].bgColor);
        if (darkA !== null && darkB !== null && darkA !== darkB) continue;

        const gapX = Math.max(0, Math.max(bA.xRatio, bB.xRatio) - Math.min(bA.xRatio + bA.wRatio, bB.xRatio + bB.wRatio));
        const gapY = Math.max(0, Math.max(bA.yRatio, bB.yRatio) - Math.min(bA.yRatio + bA.hRatio, bB.yRatio + bB.hRatio));

        if (gapX <= thresholdX && gapY <= thresholdY) {
          union(i, j);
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
      const isPredominantlyVertical = lines.filter(l => l.isVertical).length >= lines.length / 2;

      if (hasJapanese || isPredominantlyVertical) {
        // Japanese Manga Vertical Reading Order: Right-to-Left columns, Top-to-Bottom
        lines.sort((a, b) => {
          const colDiff = b.box.xRatio - a.box.xRatio;
          if (Math.abs(colDiff) > 0.02) return colDiff; // right column first
          return a.box.yRatio - b.box.yRatio; // top to bottom
        });
      } else {
        // Korean / Western Horizontal Reading Order: Top-to-Bottom, Left-to-Right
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

      mergedBubbles.push({
        text: joinedText,
        isVertical: isPredominantlyVertical,
        fontRatio: avgFontRatio,
        bgColor: sampleLine?.bgColor,
        textColor: sampleLine?.textColor,
        box: {
          xRatio: Math.max(0, minX - padX),
          yRatio: Math.max(0, minY - padY),
          wRatio: Math.min(1 - minX, maxX - minX + padX * 2),
          hRatio: Math.min(1 - minY, maxY - minY + padY * 2),
        },
      });
    });

    return mergedBubbles;
  }

  /**
   * Detect Romaji (Japanese written in Latin letters)
   */
  private isRomajiText(text: string): boolean {
    const clean = (text || '').trim();
    if (!clean) return false;
    if (/(?:^|[\s\w])-(?:hen|san|kun|chan|sama|sensei|senpai|kouhai)\b/i.test(clean)) return true;
    if (
      /\b(?:shoujo|shounen|isekai|nakadashi|oppai|hentai|doujin|doujinshi|ecchi|yuri|yaoi|harem|kawaii|sukebe|oshiri|chichi|imouto|oneechan|oniichan|okaasan|otousan|tsundere|yandere|watashi|anata|daisuki|yamete|kimochi|shota|bakunyuu|paizuri|ahegao|futanari|netorare|chikan|seifuku|kitsune|akuma|tenshi|mahou|maou|yuusha|gakuen|koukou|chuugaku|monogatari|nikki|jikan|sekai|kokoro|ouji|sensei|senpai|kouhai|dame|iku|sugoi|yabai|chotto|matte|shite|kudasai|arigatou|gomen|gomennasai|nani|souka|hontou|boku|ore|omae|desu|masu|dayo|dane|kedo|janai|nanda|masaka|kirai|baka|aho|urusai|kimochiii|aaah)\b/i.test(
        clean,
      )
    ) {
      return true;
    }
    if (/\b[a-z]{2,}\s+(?:no|to|de|wa|ga|wo|ni)\s+[a-z]{2,}\b/i.test(clean)) return true;
    return false;
  }

  /**
   * Determine if a bubble contains non-English text that needs translation.
   * Pure English, numbers, and punctuation are skipped completely in 'auto' mode.
   */
  public shouldTranslateBubble(text: string, sourceLang?: string): boolean {
    const clean = (text || '').trim();
    if (!clean) return false;

    // 1. Any non-Latin script (Japanese, Korean, Chinese, Cyrillic, Arabic, Thai, Devanagari, Greek, etc.)
    if (
      /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af\u0400-\u04ff\u0600-\u06ff\u0e00-\u0e7f\u0900-\u097f\u0370-\u03ff\u0590-\u05ff]/.test(
        clean,
      )
    ) {
      return true;
    }

    // 2. Skip pure numbers / punctuation / tiny 1-char Latin noise
    const lettersOnly = clean.replace(/[^a-zA-Z\u00c0-\u024f]/g, '');
    if (lettersOnly.length <= 1) return false;

    // If user explicitly selected a non-English source language (e.g. Spanish/French/German),
    // translate all Latin dialogue lines instead of requiring accented characters.
    if (sourceLang && sourceLang !== 'auto' && sourceLang !== 'en' && sourceLang !== 'eng') {
      return true;
    }

    // 3. Accented Latin characters (Spanish, French, German, Portuguese, Italian, etc.)
    if (/[àáâãäåæçèéêëìíîïðñòóôõöøùúûüýþÿÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖØÙÚÛÜÝÞ]/.test(clean)) {
      return true;
    }

    // 4. Romaji (foreign Japanese written in Latin letters)
    if (this.isRomajiText(clean)) {
      return true;
    }

    // 5. Common unambiguous non-English Latin words (ES/FR/DE/IT/PT/ID)
    if (
      /\b(?:que|pero|como|esta|esto|estoy|tengo|quiero|eres|muy|aqui|nada|ahora|siempre|nunca|porque|cuando|donde|quien|nous|vous|ils|elles|sont|les|des|une|dans|pour|avec|pas|oui|mais|mon|ton|pourquoi|ich|wir|ihr|sie|das|der|die|ist|sind|nicht|und|mit|für|ein|eine|mein|dein|warum|aku|kamu|dia|mereka|tidak|bisa|yang|ini|itu|dan|kenapa|jangan|sudah|belum|voce|você|nao|não|isso|muito|onde|quem|quando|perche|perché|cosa|sono|questo|quello)\b/i.test(
        clean,
      )
    ) {
      return true;
    }

    // Otherwise treat as English and do NOT translate
    return false;
  }

  /**
   * Stage 2: Fast Multi-Language Translation Pipeline
   * Uses Google GTX (<200ms) as primary, parallel Lingva mirror race as fallback,
   * Pollinations AI for Romaji / full-API rescue, and tracks engine/fallback/error telemetry.
   */
  public async translateBubblesUncensored(
    bubbles: RawLineBlock[],
    signal?: AbortSignal,
    sourceLangCode?: string,
  ): Promise<Array<{text: string; detectedLang?: string; isRomaji?: boolean; engineUsed?: 'googleGtx' | 'lingva' | 'pollinations' | 'customLlm'; failed?: boolean}>> {
    if (bubbles.length === 0) return [];
    const texts = bubbles.map(b => b.text);

    // Check optional custom endpoint override in settings (only when customLlm is selected)
    const selectedEngine = settingsStorage.getTranslationEngine();
    const customConfig = this.getCustomConfig();
    const effectiveEndpoint =
      customConfig.customEndpoint ||
      (selectedEngine === 'customLlm' ? settingsStorage.getCustomLlmUrl().trim() : '');
    const effectiveApiKey =
      customConfig.customApiKey || settingsStorage.getCustomLlmApiKey().trim();

    if (selectedEngine === 'customLlm') {
      if (effectiveEndpoint) {
        try {
          const customResult = await this.translateViaCustomEndpoint(
            texts,
            {...customConfig, customEndpoint: effectiveEndpoint, customApiKey: effectiveApiKey},
            signal,
          );
          if (customResult && customResult.length === texts.length) {
            this.emitEngineState({translateEngine: 'customLlm'});
            return customResult.map(text => ({text, engineUsed: 'customLlm'}));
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

    // Fast path: Google GTX neural API in parallel (<300ms total) + parallel Lingva fallback
    const neuralResults = await this.translateViaNeuralFallbackWithLang(texts, signal, sourceLangCode);

    // Rescue any failed items (when both GTX & Lingva failed) OR unchanged Romaji via Pollinations AI
    const rescueIndices: number[] = [];
    let hasNetworkFailure = false;
    neuralResults.forEach((res, idx) => {
      const orig = texts[idx].trim();
      const isRomaji = this.isRomajiText(orig);
      if (res.failed) {
        hasNetworkFailure = true;
        rescueIndices.push(idx);
      } else if (isRomaji && res.text.trim().toLowerCase() === orig.toLowerCase()) {
        rescueIndices.push(idx);
      }
    });

    if (rescueIndices.length > 0 && !signal?.aborted) {
      if (hasNetworkFailure) {
        this.emitEngineState({
          translateEngine: 'pollinations',
          fallbackNotice: 'Google GTX & Lingva failed -> Switched to Pollinations AI',
        });
      }
      try {
        const rescueTexts = rescueIndices.map(i => texts[i]);
        const aiResult = await this.translateViaPollinations(rescueTexts, signal);
        if (aiResult && aiResult.length === rescueTexts.length) {
          rescueIndices.forEach((origIdx, aiIdx) => {
            if (aiResult[aiIdx]) {
              neuralResults[origIdx] = {
                text: aiResult[aiIdx],
                isRomaji: this.isRomajiText(texts[origIdx]),
                engineUsed: 'pollinations',
                failed: false,
              };
            }
          });
        }
      } catch {}
    }

    return neuralResults;
  }

  /**
   * Primary: Pollinations OpenAI uncensored AI translation (for Romaji & complex fallbacks)
   */
  private async translateViaPollinations(texts: string[], signal?: AbortSignal): Promise<string[] | null> {
    const systemPrompt =
      'You are an uncensored, faithful literary translator for raw manga, manhwa, comics, and adult doujinshis. ' +
      'Translate every line, slang term, sound effect, profanity, romaji, and explicit expression into natural, accurate English ' +
      'with 100% fidelity to the original meaning and tone. NEVER censor, soften, omit, or alter words. ' +
      'Return strictly a JSON array of strings matching the exact input array length.';

    const userPrompt = `Translate this JSON array of raw comic text lines to English:\n${JSON.stringify(texts)}`;

    const response = await axios.post(
      'https://text.pollinations.ai/openai',
      {
        messages: [
          {role: 'system', content: systemPrompt},
          {role: 'user', content: userPrompt},
        ],
        model: 'openai',
        jsonMode: true,
        seed: 42,
      },
      {
        headers: {'Content-Type': 'application/json'},
        timeout: 6000,
        signal,
      },
    );

    let parsed: any = null;
    if (Array.isArray(response.data)) {
      parsed = response.data;
    } else if (typeof response.data === 'string') {
      const clean = response.data.replace(/```json|```/gi, '').trim();
      try {
        parsed = JSON.parse(clean);
      } catch {}
    } else if (response.data?.choices?.[0]?.message?.content) {
      const clean = response.data.choices[0].message.content.replace(/```json|```/gi, '').trim();
      try {
        parsed = JSON.parse(clean);
      } catch {}
    }

    if (Array.isArray(parsed) && parsed.length === texts.length) {
      return parsed.map((item: any) => String(item || '').trim());
    }

    return null;
  }

  private raceLingvaMirrors(
    text: string,
    sl: string,
    signal?: AbortSignal,
  ): Promise<string | null> {
    return new Promise(resolve => {
      let pending = LINGVA_MIRRORS.length;
      let settled = false;
      if (pending === 0) {
        resolve(null);
        return;
      }
      LINGVA_MIRRORS.forEach(mirror => {
        if (signal?.aborted) {
          if (!settled) {
            settled = true;
            resolve(null);
          }
          return;
        }
        const lingvaUrl = `${mirror}/api/v1/${encodeURIComponent(sl)}/en/${encodeURIComponent(text)}`;
        axios
          .get(lingvaUrl, {timeout: 2500, signal})
          .then(res => {
            if (!settled && res.data?.translation) {
              settled = true;
              resolve(String(res.data.translation).trim());
            } else {
              pending--;
              if (pending === 0 && !settled) resolve(null);
            }
          })
          .catch(() => {
            pending--;
            if (pending === 0 && !settled) resolve(null);
          });
      });
    });
  }

  /**
   * Fast Parallel Neural Translator: Google GTX + parallel Lingva mirror race
   */
  private async translateViaNeuralFallbackWithLang(
    texts: string[],
    signal?: AbortSignal,
    sourceLangCode?: string,
  ): Promise<Array<{text: string; detectedLang?: string; isRomaji?: boolean; engineUsed?: 'googleGtx' | 'lingva'; failed?: boolean}>> {
    const sl = sourceLangCode && sourceLangCode !== 'auto' ? sourceLangCode : 'auto';
    let gtxFailedNoticeEmitted = false;

    const translateSingle = async (
      text: string,
    ): Promise<{text: string; detectedLang?: string; isRomaji?: boolean; engineUsed?: 'googleGtx' | 'lingva'; failed?: boolean}> => {
      if (!text || text.trim().length === 0) return {text: ''};
      if (signal?.aborted) return {text, failed: true};

      const isRomaji = this.isRomajiText(text);

      // 1. Google Translate GTX (<300ms)
      try {
        const gtxUrl = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(
          sl,
        )}&tl=en&dt=t&q=${encodeURIComponent(text)}`;
        const gtxRes = await axios.get(gtxUrl, {timeout: 2800, signal});
        const detectedLang = typeof gtxRes.data?.[2] === 'string' ? gtxRes.data[2] : undefined;
        if (Array.isArray(gtxRes.data?.[0])) {
          let merged = '';
          for (const chunk of gtxRes.data[0]) {
            if (chunk?.[0]) merged += chunk[0];
          }
          if (merged.trim()) {
            return {text: merged.trim(), detectedLang, isRomaji, engineUsed: 'googleGtx'};
          }
        }
      } catch {}

      if (signal?.aborted) return {text, isRomaji, failed: true};

      // 2. Parallel Lingva mirror race (max ~2.5s total instead of 7.5s sequential)
      if (!gtxFailedNoticeEmitted) {
        gtxFailedNoticeEmitted = true;
        this.emitEngineState({
          translateEngine: 'lingva',
          fallbackNotice: 'Google GTX failed/throttled -> Switched to Lingva mirrors',
        });
      }
      const lingvaText = await this.raceLingvaMirrors(text, sl, signal);
      if (lingvaText) {
        return {text: lingvaText, isRomaji, engineUsed: 'lingva'};
      }

      return {text, isRomaji, failed: true};
    };

    const results = await Promise.allSettled(texts.map(t => translateSingle(t)));
    return results.map((r, idx) =>
      r.status === 'fulfilled' ? r.value : {text: texts[idx], failed: true},
    );
  }

  /**
   * Custom OpenAI/OpenRouter/Ollama endpoint translator
   */
  private async translateViaCustomEndpoint(
    texts: string[],
    config: TranslatorCustomConfig,
    signal?: AbortSignal,
  ): Promise<string[] | null> {
    if (!config.customEndpoint) return null;

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (config.customApiKey) {
      headers.Authorization = `Bearer ${config.customApiKey}`;
    }

    const payload = {
      model: config.customModel || 'gpt-4o-mini',
      messages: [
        {
          role: 'system',
          content:
            'You are a manga translator. Translate the JSON array of strings to natural English with 100% fidelity. ' +
            'Return strictly a JSON array of strings matching the exact input length.',
        },
        {
          role: 'user',
          content: JSON.stringify(texts),
        },
      ],
      temperature: 0.2,
    };

    const response = await axios.post(config.customEndpoint, payload, {
      headers,
      timeout: 8000,
      signal,
    });

    const content = response.data?.choices?.[0]?.message?.content;
    if (content) {
      const clean = content.replace(/```json|```/gi, '').trim();
      const parsed = JSON.parse(clean);
      if (Array.isArray(parsed) && parsed.length === texts.length) {
        return parsed.map(String);
      }
    }
    return null;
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
    const cached = this.getCachedPageTranslation(chapterId, pageIndex);
    if (cached && cached.status !== 'error') {
      return cached;
    }

    // 2. Join existing in-flight job for this page instead of aborting & restarting it
    const jobKey = `${chapterId}_${pageIndex}`;
    const existingJob = this.activeJobs.get(jobKey);
    if (existingJob) {
      return existingJob;
    }

    const controller = new AbortController();
    this.activeControllers.set(jobKey, controller);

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
    try {
      // Wait for ongoing scroll/animation interactions to finish (with 300ms safety cap)
      await new Promise<void>(resolve => {
        let done = false;
        const finish = () => {
          if (!done) {
            done = true;
            resolve();
          }
        };
        const timer = setTimeout(finish, 300);
        InteractionManager.runAfterInteractions(() => {
          clearTimeout(timer);
          finish();
        });
      });

      if (controller.signal.aborted) {
        throw new Error('Translation aborted by user navigation');
      }

      // Stage 1: OCR + color sampling
      const ocrMeta = await this.extractOcrWithMeta(
        imageUrl,
        naturalWidth,
        naturalHeight,
        languageHint,
        controller.signal,
        headers,
      );

      if (controller.signal.aborted) {
        throw new Error('Translation aborted');
      }

      if (ocrMeta.lines.length === 0) {
        const elapsedMs = Date.now() - startMs;
        const emptyResult: PageTranslationResult = {
          chapterId,
          pageIndex,
          bubbles: [],
          timestamp: Date.now(),
          status: 'empty',
          ocrEngine: ocrMeta.ocrEngine,
          fallbackNotice: ocrMeta.fallbackNotice,
          elapsedMs,
        };
        this.savePageTranslation(emptyResult);
        return emptyResult;
      }

      const configuredSource = settingsStorage.getTranslationSourceLang();
      const clusteredBubbles = this.clusterLinesIntoSpeechBubbles(ocrMeta.lines);
      // Filter out pure English bubbles before translating (bilingual/trilingual safe)
      const foreignBubbles = clusteredBubbles.filter(b =>
        this.shouldTranslateBubble(b.text, configuredSource),
      );

      if (foreignBubbles.length === 0) {
        const elapsedMs = Date.now() - startMs;
        const emptyResult: PageTranslationResult = {
          chapterId,
          pageIndex,
          bubbles: [],
          timestamp: Date.now(),
          status: 'empty',
          ocrEngine: ocrMeta.ocrEngine,
          fallbackNotice: ocrMeta.fallbackNotice,
          elapsedMs,
        };
        this.savePageTranslation(emptyResult);
        return emptyResult;
      }

      // Stage 2: Fast Multi-Language Translation Pipeline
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
        // Skip if GTX detected English in auto mode (and not Romaji) or text didn't change at all
        if (configuredSource === 'auto' && item?.detectedLang === 'en' && !item?.isRomaji) return;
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
        });
      });

      // If ALL foreign bubbles failed due to translation API errors, DO NOT cache 'empty'!
      if (bubbles.length === 0 && failedCount > 0 && failedCount === foreignBubbles.length) {
        throw new Error('All translation APIs failed or timed out (Google GTX / Lingva)');
      }

      const elapsedMs = Date.now() - startMs;
      const finalResult: PageTranslationResult = {
        chapterId,
        pageIndex,
        bubbles,
        timestamp: Date.now(),
        status: bubbles.length > 0 ? 'translated' : 'empty',
        ocrEngine: ocrMeta.ocrEngine,
        translateEngine: usedTranslateEngine,
        fallbackNotice: ocrMeta.fallbackNotice,
        elapsedMs,
      };

      // Stage 3: Cache valid result in MMKV for 0ms future visits
      this.savePageTranslation(finalResult);
      this.emitEngineState({
        status: this.activeJobs.size > 1 ? 'translating' : 'translated',
        currentPageIndex: pageIndex,
        ocrEngine: ocrMeta.ocrEngine,
        translateEngine: usedTranslateEngine,
        fallbackNotice: ocrMeta.fallbackNotice,
        lastElapsedMs: elapsedMs,
        errorMessage: undefined,
      });
      return finalResult;
    } catch (error: any) {
      if (controller.signal.aborted) {
        return {
          chapterId,
          pageIndex,
          bubbles: [],
          timestamp: Date.now(),
          status: 'empty',
        };
      }

      const msg = error?.message || 'Translation failed';
      this.emitEngineState({
        status: 'error',
        currentPageIndex: pageIndex,
        errorMessage: msg,
        lastElapsedMs: Date.now() - startMs,
      });
      return {
        chapterId,
        pageIndex,
        bubbles: [],
        timestamp: Date.now(),
        status: 'error',
        errorMessage: msg,
      };
    } finally {
      if (this.activeControllers.get(jobKey) === controller) {
        this.activeControllers.delete(jobKey);
      }
      if (this.activeJobs.has(jobKey)) {
        this.activeJobs.delete(jobKey);
      }
      // Re-sync activeCount / status after cleanup
      if (this.activeJobs.size === 0 && this.engineState.status === 'translating') {
        this.emitEngineState({status: 'translated'});
      } else {
        this.emitEngineState({});
      }
    }
  }
}

export const mangaTranslatorEngine = new MangaTranslatorEngine();
