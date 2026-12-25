import type {
  ActiveTranslationJob,
  PageTranslationResult,
  TranslationEngineState,
  TranslationJobStage,
} from './mangaTranslatorEngine';

export type TranslationUiPhase =
  | 'off'
  | 'on'
  | 'starting'
  | 'processing'
  | 'translating'
  | 'failed'
  | 'done';

export type TranslationUiTone = 'off' | 'on' | 'active' | 'done' | 'failed';

export type TranslationPillIcon =
  | 'translate-off'
  | 'translate'
  | 'spinner'
  | 'alert-circle'
  | 'check-circle';

export interface TranslationUiState {
  phase: TranslationUiPhase;
  enabled: boolean;
  tone: TranslationUiTone;
  pillLabel: string;
  pillIcon: TranslationPillIcon;
  headline: string;
  hint?: string;
  percent: number;
  totalPages: number;
  completedPages: number;
  translatedPages: number;
  emptyPages: number;
  failedPages: number;
  pendingPages: number;
  bubbleCount: number;
  activeCount: number;
  activeOnCurrentPage: boolean;
  currentPageIndex: number;
  currentPageStatus?: PageTranslationResult['status'];
  currentPageBubbles: number;
  currentPageError?: string;
  canRetry: boolean;
  engineLabel?: string;
  elapsedLabel?: string;
  ocrEngine?: string;
  translateEngine?: string;
  jobStage?: TranslationJobStage;
}

export interface DeriveTranslationUiInput {
  enabled: boolean;
  pagesCount: number;
  loadingPages?: boolean;
  currentPageIndex: number;
  chapterId?: string;
  pageTranslations: Record<number, PageTranslationResult>;
  engineState?: TranslationEngineState;
}

const STAGE_PROGRESS_CREDIT: Record<TranslationJobStage, number> = {
  ocr: 0.35,
  translating: 0.7,
};

const OCR_ENGINE_LABELS: Record<string, string> = {
  mlKit: 'ML Kit',
  ocrSpace: 'OCR.space',
  cache: 'Cache',
};

const TRANSLATE_ENGINE_LABELS: Record<string, string> = {
  googleGtx: 'GTX',
  lingva: 'Lingva',
  pollinations: 'Pollinations',
  customLlm: 'Custom LLM',
  cache: 'Cache',
};

export function formatTranslationEngineLabel(
  ocrEngine?: string,
  translateEngine?: string,
): string | undefined {
  const parts: string[] = [];
  const ocr = ocrEngine ? OCR_ENGINE_LABELS[ocrEngine] || ocrEngine : undefined;
  const translator = translateEngine
    ? TRANSLATE_ENGINE_LABELS[translateEngine] || translateEngine
    : undefined;
  // A cached page only needs one "Cache" badge instead of "Cache + Cache".
  if (ocr === 'Cache' && translator === 'Cache') return 'Cache';
  if (ocr && ocr !== 'Cache') parts.push(ocr);
  if (translator) parts.push(translator);
  if (parts.length === 0 && ocr) parts.push(ocr);
  return parts.length > 0 ? parts.join(' + ') : undefined;
}

export function formatTranslationElapsed(ms?: number): string | undefined {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return undefined;
  if (ms < 1000) return `${Math.max(1, Math.round(ms))}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function getActiveJobs(
  engineState: TranslationEngineState | undefined,
  chapterId: string | undefined,
): ActiveTranslationJob[] {
  if (!engineState) return [];
  const rawJobs: ActiveTranslationJob[] = Array.isArray(engineState.activeJobs)
    ? engineState.activeJobs
    : engineState.activeCount > 0 && typeof engineState.currentPageIndex === 'number'
      ? [
          {
            chapterId: chapterId || '',
            pageIndex: engineState.currentPageIndex,
            stage: engineState.currentStage === 'translating' ? 'translating' : 'ocr',
          },
        ]
      : [];
  if (!chapterId) return rawJobs;
  return rawJobs.filter(job => !job.chapterId || job.chapterId === chapterId);
}

/**
 * Derive the complete translation button / bubble presentation from the
 * reader's page results plus live engine metadata.
 *
 * Critical invariant: when translation is OFF the UI is always neutral "OFF",
 * regardless of stale engine telemetry (this is the green-dot-when-off bug).
 */
export function deriveTranslationUiState(
  input: DeriveTranslationUiInput,
): TranslationUiState {
  const {
    enabled,
    pagesCount,
    loadingPages = false,
    currentPageIndex,
    chapterId,
    pageTranslations,
    engineState,
  } = input;

  const totalPages = Math.max(0, Math.floor(pagesCount || 0));
  const translations = pageTranslations || {};
  const activeJobs = getActiveJobs(engineState, chapterId);

  let completedPages = 0;
  let translatedPages = 0;
  let emptyPages = 0;
  let failedPages = 0;
  let bubbleCount = 0;

  for (let i = 0; i < totalPages; i++) {
    const page = translations[i];
    if (!page) continue;
    if (page.status === 'error') {
      failedPages++;
      continue;
    }
    completedPages++;
    if (page.status === 'translated' || page.status === 'cached') {
      translatedPages++;
    } else {
      emptyPages++;
    }
    bubbleCount += page.bubbles?.length || 0;
  }

  const currentResult = translations[currentPageIndex];
  const currentJob = activeJobs.find(job => job.pageIndex === currentPageIndex);

  // Fractional credit for an in-flight page makes the bar/percent move during
  // OCR and bubble translation instead of sitting frozen until the page lands.
  let activeCredit = 0;
  for (const job of activeJobs) {
    const page = translations[job.pageIndex];
    if (page && page.status !== 'error') continue;
    activeCredit += STAGE_PROGRESS_CREDIT[job.stage] ?? STAGE_PROGRESS_CREDIT.ocr;
  }
  activeCredit = Math.min(activeCredit, Math.max(0, totalPages - completedPages));
  const percent =
    totalPages > 0
      ? Math.min(100, Math.round(((completedPages + activeCredit) / totalPages) * 100))
      : 0;

  let phase: TranslationUiPhase;
  if (!enabled) {
    phase = 'off';
  } else if (currentJob) {
    phase = currentJob.stage === 'translating' ? 'translating' : 'processing';
  } else if (currentResult?.status === 'error') {
    phase = 'failed';
  } else if (activeJobs.length > 0) {
    phase = activeJobs[0].stage === 'translating' ? 'translating' : 'processing';
  } else if (currentResult) {
    phase = 'done';
  } else if (
    engineState?.status === 'error' &&
    engineState.currentPageIndex === currentPageIndex
  ) {
    // Engine telemetry arrives a microtask before the page result is stored
    // by the reader; keep the failed state steady instead of flickering.
    phase = 'failed';
  } else if (
    engineState?.status === 'translated' &&
    engineState.currentPageIndex === currentPageIndex
  ) {
    phase = 'done';
  } else if (loadingPages || totalPages === 0) {
    phase = 'starting';
  } else {
    phase = 'on';
  }

  const ocrEngine = currentResult?.ocrEngine ?? engineState?.ocrEngine;
  const translateEngine = currentResult?.translateEngine ?? engineState?.translateEngine;
  const engineLabel = formatTranslationEngineLabel(ocrEngine, translateEngine);
  const elapsedMs =
    currentResult?.elapsedMs ?? (phase === 'done' ? engineState?.lastElapsedMs : undefined);
  const elapsedLabel = formatTranslationElapsed(elapsedMs);

  let tone: TranslationUiTone;
  let pillLabel: string;
  let pillIcon: TranslationPillIcon;
  let headline: string;
  let hint: string | undefined;

  switch (phase) {
    case 'off':
      tone = 'off';
      pillLabel = 'OFF';
      pillIcon = 'translate-off';
      headline = 'Translation off';
      break;
    case 'starting':
      tone = 'on';
      pillLabel = 'START';
      pillIcon = 'spinner';
      headline = loadingPages || totalPages === 0 ? 'Waiting for pages…' : 'Starting translation…';
      break;
    case 'processing':
      tone = 'active';
      pillLabel = 'OCR';
      pillIcon = 'spinner';
      headline = currentJob ? 'Reading text (OCR)…' : 'Pre-reading next page…';
      break;
    case 'translating':
      tone = 'active';
      pillLabel = `${percent}%`;
      pillIcon = 'spinner';
      headline = currentJob ? 'Translating bubbles…' : 'Pre-translating next pages…';
      break;
    case 'failed':
      tone = 'failed';
      pillLabel = 'FAIL';
      pillIcon = 'alert-circle';
      headline = 'Translation failed';
      break;
    case 'done':
      tone = 'done';
      pillLabel = 'DONE';
      pillIcon = 'check-circle';
      headline = currentResult?.status === 'empty' ? 'No text to translate' : 'Translation ready';
      break;
    case 'on':
    default:
      tone = 'on';
      pillLabel = 'ON';
      pillIcon = 'translate';
      headline = 'Translator on';
      break;
  }

  const pendingPages = Math.max(0, totalPages - completedPages - failedPages);
  if (phase === 'done' && pendingPages > 0) {
    hint = `${pendingPages} more page${pendingPages === 1 ? '' : 's'} translate${
      pendingPages === 1 ? 's' : ''
    } as you read`;
  }

  const currentPageError =
    phase === 'failed'
      ? currentResult?.errorMessage || engineState?.errorMessage || 'Translation failed'
      : undefined;

  return {
    phase,
    enabled,
    tone,
    pillLabel,
    pillIcon,
    headline,
    hint,
    percent,
    totalPages,
    completedPages,
    translatedPages,
    emptyPages,
    failedPages,
    pendingPages,
    bubbleCount,
    activeCount: activeJobs.length,
    activeOnCurrentPage: Boolean(currentJob),
    currentPageIndex,
    currentPageStatus: currentResult?.status,
    currentPageBubbles: currentResult?.bubbles?.length || 0,
    currentPageError,
    canRetry: phase === 'failed',
    engineLabel,
    elapsedLabel,
    ocrEngine,
    translateEngine,
    jobStage: currentJob?.stage ?? activeJobs[0]?.stage,
  };
}
