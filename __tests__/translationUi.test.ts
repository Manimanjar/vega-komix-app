import type {
  PageTranslationResult,
  TranslationEngineState,
  TranslatedBubble,
} from '../src/lib/translator/mangaTranslatorEngine';
import {
  deriveTranslationUiState,
  formatTranslationElapsed,
  formatTranslationEngineLabel,
} from '../src/lib/translator/translationUi';

const box = {xRatio: 0.1, yRatio: 0.1, wRatio: 0.3, hRatio: 0.1};

const bubble = (id: string): TranslatedBubble => ({
  id,
  originalText: 'こんにちは',
  translatedText: 'Hello',
  box,
});

function pageResult(
  pageIndex: number,
  overrides: Partial<PageTranslationResult> = {},
): PageTranslationResult {
  return {
    chapterId: 'chapter-1',
    pageIndex,
    bubbles: [bubble(`b_${pageIndex}_0`)],
    timestamp: 1,
    status: 'translated',
    ocrEngine: 'mlKit',
    translateEngine: 'googleGtx',
    elapsedMs: 1200,
    ...overrides,
  };
}

function engineState(
  overrides: Partial<TranslationEngineState> = {},
): TranslationEngineState {
  return {
    status: 'idle',
    activeCount: 0,
    activeJobs: [],
    ...overrides,
  };
}

const baseInput = {
  enabled: true,
  pagesCount: 5,
  loadingPages: false,
  currentPageIndex: 0,
  chapterId: 'chapter-1',
  pageTranslations: {} as Record<number, PageTranslationResult>,
  engineState: engineState(),
};

describe('deriveTranslationUiState', () => {
  it('stays neutral OFF even when stale engine state says translated and pages are cached', () => {
    const ui = deriveTranslationUiState({
      ...baseInput,
      enabled: false,
      pageTranslations: {0: pageResult(0)},
      engineState: engineState({
        status: 'translated',
        currentPageIndex: 0,
        ocrEngine: 'mlKit',
        translateEngine: 'googleGtx',
      }),
    });

    expect(ui.phase).toBe('off');
    expect(ui.tone).toBe('off');
    expect(ui.pillLabel).toBe('OFF');
    expect(ui.pillIcon).toBe('translate-off');
    expect(ui.headline).toBe('Translation off');
    expect(ui.canRetry).toBe(false);
  });

  it('shows a starting state while the chapter pages are still loading', () => {
    const ui = deriveTranslationUiState({
      ...baseInput,
      pagesCount: 0,
      loadingPages: true,
      engineState: undefined,
    });

    expect(ui.phase).toBe('starting');
    expect(ui.tone).toBe('on');
    expect(ui.pillLabel).toBe('START');
    expect(ui.pillIcon).toBe('spinner');
    expect(ui.headline).toContain('Waiting for pages');
  });

  it('shows ON when enabled and idle with pages ready but no result yet', () => {
    const ui = deriveTranslationUiState({
      ...baseInput,
      pagesCount: 3,
      pageTranslations: {},
      engineState: engineState({status: 'idle'}),
    });

    expect(ui.phase).toBe('on');
    expect(ui.tone).toBe('on');
    expect(ui.pillLabel).toBe('ON');
    expect(ui.pillIcon).toBe('translate');
  });

  it('shows OCR processing while the current page OCR job is active', () => {
    const ui = deriveTranslationUiState({
      ...baseInput,
      pagesCount: 4,
      engineState: engineState({
        status: 'translating',
        activeCount: 1,
        currentPageIndex: 0,
        currentStage: 'ocr',
        activeJobs: [{chapterId: 'chapter-1', pageIndex: 0, stage: 'ocr'}],
        ocrEngine: 'mlKit',
      }),
    });

    expect(ui.phase).toBe('processing');
    expect(ui.tone).toBe('active');
    expect(ui.pillLabel).toBe('OCR');
    expect(ui.pillIcon).toBe('spinner');
    expect(ui.headline).toBe('Reading text (OCR)…');
    expect(ui.activeOnCurrentPage).toBe(true);
    expect(ui.jobStage).toBe('ocr');
    expect(ui.percent).toBeGreaterThan(0);
    expect(ui.percent).toBeLessThan(20);
  });

  it('shows translating with percent when bubble translation is active', () => {
    const ui = deriveTranslationUiState({
      ...baseInput,
      pagesCount: 4,
      pageTranslations: {0: pageResult(0)},
      engineState: engineState({
        status: 'translating',
        activeCount: 1,
        activeJobs: [{chapterId: 'chapter-1', pageIndex: 1, stage: 'translating'}],
      }),
    });

    // (1 completed page + 0.7 in-flight credit) / 4 = 43%
    expect(ui.percent).toBe(43);
    expect(ui.phase).toBe('translating');
    expect(ui.tone).toBe('active');
    expect(ui.pillLabel).toBe('43%');
    expect(ui.pillIcon).toBe('spinner');
    expect(ui.headline).toBe('Pre-translating next pages…');
    expect(ui.activeOnCurrentPage).toBe(false);
    expect(ui.completedPages).toBe(1);
    expect(ui.bubbleCount).toBe(1);
  });

  it('reports the current page bubble translation headline when it is the active page', () => {
    const ui = deriveTranslationUiState({
      ...baseInput,
      pagesCount: 4,
      engineState: engineState({
        status: 'translating',
        activeCount: 1,
        activeJobs: [{chapterId: 'chapter-1', pageIndex: 0, stage: 'translating'}],
      }),
    });

    expect(ui.phase).toBe('translating');
    expect(ui.headline).toBe('Translating bubbles…');
    expect(ui.activeOnCurrentPage).toBe(true);
    expect(ui.percent).toBe(18); // round(0.7 / 4 * 100)
  });

  it('shows failed with error and retry when the current page errored and no retry is running', () => {
    const ui = deriveTranslationUiState({
      ...baseInput,
      pagesCount: 3,
      pageTranslations: {
        0: pageResult(0, {
          status: 'error',
          bubbles: [],
          errorMessage: 'All translation APIs failed or timed out',
        }),
      },
      engineState: engineState({status: 'error', errorMessage: 'stale', currentPageIndex: 0}),
    });

    expect(ui.phase).toBe('failed');
    expect(ui.tone).toBe('failed');
    expect(ui.pillLabel).toBe('FAIL');
    expect(ui.pillIcon).toBe('alert-circle');
    expect(ui.currentPageError).toBe('All translation APIs failed or timed out');
    expect(ui.canRetry).toBe(true);
    expect(ui.failedPages).toBe(1);
    expect(ui.completedPages).toBe(0);
    expect(ui.percent).toBe(0);
  });

  it('does not hide a current-page failure behind a background prefetch job', () => {
    const ui = deriveTranslationUiState({
      ...baseInput,
      pagesCount: 4,
      pageTranslations: {
        0: pageResult(0, {status: 'error', bubbles: [], errorMessage: 'boom'}),
      },
      engineState: engineState({
        status: 'translating',
        activeCount: 1,
        activeJobs: [{chapterId: 'chapter-1', pageIndex: 1, stage: 'ocr'}],
      }),
    });

    expect(ui.phase).toBe('failed');
    expect(ui.canRetry).toBe(true);
  });

  it('fails over to engine error telemetry before the page result microtask lands', () => {
    const ui = deriveTranslationUiState({
      ...baseInput,
      pagesCount: 3,
      engineState: engineState({
        status: 'error',
        currentPageIndex: 0,
        errorMessage: 'OCR unavailable',
      }),
    });

    expect(ui.phase).toBe('failed');
    expect(ui.currentPageError).toBe('OCR unavailable');
    expect(ui.canRetry).toBe(true);
  });

  it('shows done with percent, stats, engine label and lazy hint once the page is ready', () => {
    const ui = deriveTranslationUiState({
      ...baseInput,
      pagesCount: 5,
      pageTranslations: {
        0: pageResult(0, {bubbles: [bubble('a'), bubble('b')]}),
        1: pageResult(1, {bubbles: [bubble('c')]}),
      },
      engineState: engineState({
        status: 'translated',
        currentPageIndex: 0,
        lastElapsedMs: 1200,
        ocrEngine: 'mlKit',
        translateEngine: 'googleGtx',
      }),
    });

    expect(ui.phase).toBe('done');
    expect(ui.tone).toBe('done');
    expect(ui.pillLabel).toBe('DONE');
    expect(ui.pillIcon).toBe('check-circle');
    expect(ui.headline).toBe('Translation ready');
    expect(ui.percent).toBe(40);
    expect(ui.completedPages).toBe(2);
    expect(ui.translatedPages).toBe(2);
    expect(ui.pendingPages).toBe(3);
    expect(ui.bubbleCount).toBe(3);
    expect(ui.engineLabel).toBe('ML Kit + GTX');
    expect(ui.elapsedLabel).toBe('1.2s');
    expect(ui.hint).toBe('3 more pages translate as you read');
    expect(ui.canRetry).toBe(false);
  });

  it('treats an empty page (no text / already target language) as done without bubbles', () => {
    const ui = deriveTranslationUiState({
      ...baseInput,
      pagesCount: 1,
      pageTranslations: {
        0: pageResult(0, {status: 'empty', bubbles: [], ocrEngine: 'mlKit'}),
      },
    });

    expect(ui.phase).toBe('done');
    expect(ui.percent).toBe(100);
    expect(ui.emptyPages).toBe(1);
    expect(ui.headline).toBe('No text to translate');
    expect(ui.hint).toBeUndefined();
  });

  it('excludes failed pages from completed progress and counts them separately', () => {
    const ui = deriveTranslationUiState({
      ...baseInput,
      pagesCount: 4,
      pageTranslations: {
        0: pageResult(0),
        1: pageResult(1, {status: 'error', bubbles: [], errorMessage: 'timeout'}),
      },
    });

    expect(ui.phase).toBe('done');
    expect(ui.completedPages).toBe(1);
    expect(ui.failedPages).toBe(1);
    expect(ui.pendingPages).toBe(2);
    expect(ui.percent).toBe(25);
  });

  it('ignores active jobs belonging to a different chapter', () => {
    const ui = deriveTranslationUiState({
      ...baseInput,
      pagesCount: 2,
      pageTranslations: {0: pageResult(0)},
      engineState: engineState({
        status: 'translating',
        activeCount: 1,
        activeJobs: [{chapterId: 'other-chapter', pageIndex: 0, stage: 'ocr'}],
      }),
    });

    expect(ui.phase).toBe('done');
    expect(ui.activeCount).toBe(0);
  });

  it('animates progress through OCR and translating stages before settling', () => {
    const ocr = deriveTranslationUiState({
      ...baseInput,
      pagesCount: 2,
      engineState: engineState({
        activeJobs: [{chapterId: 'chapter-1', pageIndex: 0, stage: 'ocr'}],
        activeCount: 1,
      }),
    });
    const translating = deriveTranslationUiState({
      ...baseInput,
      pagesCount: 2,
      engineState: engineState({
        activeJobs: [{chapterId: 'chapter-1', pageIndex: 0, stage: 'translating'}],
        activeCount: 1,
      }),
    });
    const done = deriveTranslationUiState({
      ...baseInput,
      pagesCount: 2,
      pageTranslations: {0: pageResult(0)},
      engineState: engineState({status: 'translated', currentPageIndex: 0}),
    });

    expect(ocr.percent).toBeLessThan(translating.percent);
    expect(translating.percent).toBe(35);
    expect(done.percent).toBe(50);
  });
});

describe('translation UI formatting helpers', () => {
  it('formats engine labels for OCR and translation providers', () => {
    expect(formatTranslationEngineLabel('mlKit', 'googleGtx')).toBe('ML Kit + GTX');
    expect(formatTranslationEngineLabel('ocrSpace', 'lingva')).toBe('OCR.space + Lingva');
    expect(formatTranslationEngineLabel('mlKit', 'customLlm')).toBe('ML Kit + Custom LLM');
    expect(formatTranslationEngineLabel('cache', 'cache')).toBe('Cache');
    expect(formatTranslationEngineLabel(undefined, undefined)).toBeUndefined();
  });

  it('formats elapsed time compactly', () => {
    expect(formatTranslationElapsed(420)).toBe('420ms');
    expect(formatTranslationElapsed(1200)).toBe('1.2s');
    expect(formatTranslationElapsed(undefined)).toBeUndefined();
  });
});
