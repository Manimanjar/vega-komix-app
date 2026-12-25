import React from 'react';
import renderer, {act} from 'react-test-renderer';
import type {
  PageTranslationResult,
  TranslationEngineState,
} from '../src/lib/translator/mangaTranslatorEngine';
import {deriveTranslationUiState} from '../src/lib/translator/translationUi';
import {ReaderHUD} from '../src/components/reader/ReaderHUD';
import {ReaderToast} from '../src/components/reader/ReaderToast';

jest.mock('../src/lib/translator/useTranslatedTitle', () => ({
  useTranslatedTitle: (title: string) => ({translated: title}),
}));

jest.mock('@react-native-community/slider', () => {
  const ReactLib = require('react');
  const {View} = require('react-native');
  return function MockSlider(props: any) {
    return ReactLib.createElement(View, props);
  };
});

function collectText(node: renderer.ReactTestRendererJSON | renderer.ReactTestRendererJSON[] | null): string {
  if (!node) return '';
  if (Array.isArray(node)) return node.map(collectText).join('');
  if (typeof node === 'string') return node;
  const children = node.children;
  if (!children) return '';
  return children
    .map(child => (typeof child === 'string' ? child : collectText(child)))
    .join('');
}

function pageResult(
  pageIndex: number,
  overrides: Partial<PageTranslationResult> = {},
): PageTranslationResult {
  return {
    chapterId: 'ch-1',
    pageIndex,
    bubbles: [
      {
        id: `b_${pageIndex}`,
        originalText: 'こんにちは',
        translatedText: 'Hello',
        box: {xRatio: 0.1, yRatio: 0.1, wRatio: 0.3, hRatio: 0.1},
      },
    ],
    timestamp: 1,
    status: 'translated',
    ocrEngine: 'mlKit',
    translateEngine: 'googleGtx',
    elapsedMs: 1200,
    ...overrides,
  };
}

const emptyEngine: TranslationEngineState = {
  status: 'idle',
  activeCount: 0,
  activeJobs: [],
};

function baseHudProps() {
  return {
    visible: true,
    title: 'Test Comic',
    chapterTitle: 'Chapter 1',
    currentPage: 0,
    totalPages: 4,
    allChapters: [],
    currentChapterIndex: 0,
    readingMode: 'webtoon' as const,
    orientationMode: 'portrait' as const,
    theme: 'dark' as const,
    onBack: jest.fn(),
    onSelectChapter: jest.fn(),
    onPrevChapter: jest.fn(),
    onNextChapter: jest.fn(),
    onToggleReadingMode: jest.fn(),
    onToggleOrientation: jest.fn(),
    onOpenSettings: jest.fn(),
  };
}

describe('ReaderHUD translation pill and progress bubble', () => {
  it('renders only the neutral OFF state even when engine telemetry is stale green', () => {
    const ui = deriveTranslationUiState({
      enabled: false,
      pagesCount: 4,
      loadingPages: false,
      currentPageIndex: 0,
      chapterId: 'ch-1',
      pageTranslations: {0: pageResult(0)},
      engineState: {
        status: 'translated',
        activeCount: 0,
        activeJobs: [],
        currentPageIndex: 0,
        ocrEngine: 'mlKit',
        translateEngine: 'googleGtx',
      },
    });
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(
        <ReaderHUD
          {...baseHudProps()}
          translateEnabled={false}
          translationUi={ui}
          onToggleTranslate={jest.fn()}
        />,
      );
    });
    const text = collectText(tree.toJSON());
    expect(text).toContain('OFF');
    expect(text).not.toContain('DONE');
    expect(text).not.toContain('ON');
    expect(text).not.toContain('Translation ready');
    expect(text).toContain('Continuous');
    tree.unmount();
  });

  it('renders active translating progress and chapter stats inside the bubble', () => {
    const ui = deriveTranslationUiState({
      enabled: true,
      pagesCount: 4,
      loadingPages: false,
      currentPageIndex: 0,
      chapterId: 'ch-1',
      pageTranslations: {0: pageResult(0, {bubbles: [pageResult(0).bubbles[0], pageResult(0).bubbles[0]]})},
      engineState: {
        status: 'translating',
        activeCount: 1,
        activeJobs: [{chapterId: 'ch-1', pageIndex: 1, stage: 'translating'}],
        currentPageIndex: 0,
      },
    });
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(
        <ReaderHUD
          {...baseHudProps()}
          translateEnabled
          translationUi={ui}
          onToggleTranslate={jest.fn()}
          onRetryCurrentPage={jest.fn()}
        />,
      );
    });
    const text = collectText(tree.toJSON());
    expect(text).toContain('43%');
    expect(text).toContain('Pre-translating next pages');
    expect(text).toContain('1/4 pages');
    expect(text).toContain('2 bubbles');
    expect(text).toContain('ML Kit + GTX');
    tree.unmount();
  });

  it('shows the failed pill with error details and a working retry action', () => {
    const onRetry = jest.fn();
    const ui = deriveTranslationUiState({
      enabled: true,
      pagesCount: 4,
      loadingPages: false,
      currentPageIndex: 0,
      chapterId: 'ch-1',
      pageTranslations: {
        0: pageResult(0, {
          status: 'error',
          bubbles: [],
          errorMessage: 'All translation APIs failed or timed out',
        }),
      },
      engineState: emptyEngine,
    });
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(
        <ReaderHUD
          {...baseHudProps()}
          translateEnabled
          translationUi={ui}
          onToggleTranslate={jest.fn()}
          onRetryCurrentPage={onRetry}
        />,
      );
    });
    const text = collectText(tree.toJSON());
    expect(text).toContain('FAIL');
    expect(text).toContain('Translation failed');
    expect(text).toContain('0/4 pages');
    expect(text).toContain('All translation APIs failed or timed out');

    const retry = tree.root.find(
      node => node.props?.accessibilityLabel === 'Retry translating current page',
    );
    act(() => {
      retry.props.onPress();
    });
    expect(onRetry).toHaveBeenCalledTimes(1);
    tree.unmount();
  });

  it('shows the done state with lazy prefetch hint', () => {
    const ui = deriveTranslationUiState({
      enabled: true,
      pagesCount: 4,
      loadingPages: false,
      currentPageIndex: 0,
      chapterId: 'ch-1',
      pageTranslations: {0: pageResult(0)},
      engineState: {...emptyEngine, status: 'translated', currentPageIndex: 0},
    });
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(
        <ReaderHUD
          {...baseHudProps()}
          translateEnabled
          translationUi={ui}
          onToggleTranslate={jest.fn()}
        />,
      );
    });
    const text = collectText(tree.toJSON());
    expect(text).toContain('DONE');
    expect(text).toContain('Translation ready');
    expect(text).toContain('25%');
    expect(text).toContain('3 more pages translate as you read');
    tree.unmount();
  });
});

describe('ReaderToast', () => {
  it('renders a compact animated toast and auto-dismisses it', () => {
    jest.useFakeTimers();
    let tree: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(
        <ReaderToast
          toast={{id: 1, text: 'Live translation OFF', tone: 'info', durationMs: 1000}}
        />,
      );
    });
    expect(collectText(tree!.toJSON())).toContain('Live translation OFF');

    act(() => {
      jest.advanceTimersByTime(1600);
    });
    expect(tree!.toJSON()).toBeNull();
    act(() => {
      tree!.unmount();
    });
    jest.useRealTimers();
  });
});
