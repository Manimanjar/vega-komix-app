import {NativeModules} from 'react-native';
import {mangaTranslatorEngine} from '../src/lib/translator/mangaTranslatorEngine';
import {settingsStorage} from '../src/lib/storage';

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

async function waitFor(predicate: () => boolean, timeoutMs = 800): Promise<void> {
  const start = Date.now();
  while (!predicate() && Date.now() - start < timeoutMs) {
    await wait(10);
  }
}

function mochaLines() {
  return [
    {
      text: 'こんにちは',
      x: 100,
      y: 100,
      w: 220,
      h: 60,
      bgColor: '#ffffff',
      textColor: '#000000',
      fontWeight: 'regular',
      isVertical: false,
    },
  ];
}

function jsonResponse(body: any) {
  return Promise.resolve({
    ok: true,
    status: 200,
    json: async () => body,
  } as any);
}

describe('translator engine cancellation and lifecycle', () => {
  const originalNative = (NativeModules as any).VegaMangaOcr;
  const originalFetch = global.fetch;
  let prevTarget: string;
  let prevSource: string;
  let prevEngine: any;
  let prevOcrKey: string;
  let prevCloudFallback: boolean;

  beforeEach(() => {
    prevTarget = settingsStorage.getTranslationTargetLang();
    prevSource = settingsStorage.getTranslationSourceLang();
    prevEngine = settingsStorage.getTranslationEngine();
    prevOcrKey = settingsStorage.getOcrSpaceApiKey();
    prevCloudFallback = settingsStorage.isCloudOcrFallbackEnabled();
    settingsStorage.setTranslationTargetLang('en');
    settingsStorage.setTranslationSourceLang('auto');
    settingsStorage.setTranslationEngine('mlKitAuto');
    settingsStorage.setOcrSpaceApiKey('');
    settingsStorage.setCloudOcrFallbackEnabled(false);
  });

  afterEach(() => {
    mangaTranslatorEngine.cancelChapterTranslations();
    (NativeModules as any).VegaMangaOcr = originalNative;
    (global as any).fetch = originalFetch;
    settingsStorage.setTranslationTargetLang(prevTarget);
    settingsStorage.setTranslationSourceLang(prevSource);
    settingsStorage.setTranslationEngine(prevEngine);
    settingsStorage.setOcrSpaceApiKey(prevOcrKey);
    settingsStorage.setCloudOcrFallbackEnabled(prevCloudFallback);
  });

  it('exposes active job metadata, then cancels to idle with aborted results and no late translated state', async () => {
    let resolveOcr!: (value: any) => void;
    (NativeModules as any).VegaMangaOcr = {
      recognizeTextAndColors: jest.fn(
        () =>
          new Promise(resolve => {
            resolveOcr = resolve;
          }),
      ),
    };
    const chapterId = `life-cancel-${Date.now()}-${Math.random()}`;
    const emitted: string[] = [];
    const unsubscribe = mangaTranslatorEngine.subscribeEngineState(state => {
      emitted.push(state.status);
    });

    const job = mangaTranslatorEngine.translatePage(
      chapterId,
      0,
      'https://example.com/cancel-page.jpg',
      1000,
      1500,
      'auto',
    );
    await wait(90);

    const running = mangaTranslatorEngine.getEngineState();
    expect(running.status).toBe('translating');
    expect(running.activeCount).toBe(1);
    expect(running.activeJobs).toEqual([
      {chapterId, pageIndex: 0, stage: 'ocr'},
    ]);

    mangaTranslatorEngine.cancelChapterTranslations(chapterId);
    const cancelled = mangaTranslatorEngine.getEngineState();
    expect(cancelled.status).toBe('idle');
    expect(cancelled.activeCount).toBe(0);
    expect(cancelled.activeJobs).toEqual([]);
    expect(cancelled.errorMessage).toBeUndefined();

    emitted.length = 0;
    resolveOcr({width: 1000, height: 1500, scriptUsed: 'japanese', lines: []});
    const result = await job;
    await wait(20);

    expect(result.aborted).toBe(true);
    expect(result.status).toBe('empty');
    expect(result.bubbles).toEqual([]);
    expect(mangaTranslatorEngine.getEngineState().status).toBe('idle');
    expect(emitted).not.toContain('translated');
    unsubscribe();
  });

  it('cancels a specific page when its job key includes the image URL hash', async () => {
    let resolveOcr!: (value: any) => void;
    (NativeModules as any).VegaMangaOcr = {
      recognizeTextAndColors: jest.fn(
        () =>
          new Promise(resolve => {
            resolveOcr = resolve;
          }),
      ),
    };
    const chapterId = `life-page-cancel-${Date.now()}-${Math.random()}`;
    const imageUrl = 'https://example.com/hash-page.jpg';
    const job = mangaTranslatorEngine.translatePage(
      chapterId,
      0,
      imageUrl,
      1000,
      1500,
      'auto',
    );
    await wait(90);
    expect(mangaTranslatorEngine.getEngineState().activeCount).toBe(1);

    mangaTranslatorEngine.cancelPageTranslation(chapterId, 0, imageUrl);
    expect(mangaTranslatorEngine.getEngineState().status).toBe('idle');
    expect(mangaTranslatorEngine.getEngineState().activeCount).toBe(0);

    resolveOcr({width: 1000, height: 1500, scriptUsed: 'japanese', lines: []});
    const result = await job;
    expect(result.aborted).toBe(true);
    expect(mangaTranslatorEngine.getEngineState().status).toBe('idle');
  });

  it('moves the active job from ocr to translating stage and exposes final telemetry', async () => {
    let resolveFetch!: (value: any) => void;
    const fetchMock = jest.fn(
      () =>
        new Promise(resolve => {
          resolveFetch = resolve;
        }),
    );
    (global as any).fetch = fetchMock;
    (NativeModules as any).VegaMangaOcr = {
      recognizeTextAndColors: jest.fn(async () => ({
        width: 1000,
        height: 1500,
        scriptUsed: 'japanese',
        lines: mochaLines(),
      })),
    };
    const chapterId = `life-stages-${Date.now()}-${Math.random()}`;
    const job = mangaTranslatorEngine.translatePage(
      chapterId,
      0,
      'https://example.com/stage-page.jpg',
      1000,
      1500,
      'auto',
    );

    await waitFor(() => fetchMock.mock.calls.length > 0);
    const during = mangaTranslatorEngine.getEngineState();
    expect(during.status).toBe('translating');
    expect(during.activeCount).toBe(1);
    expect(during.currentPageIndex).toBe(0);
    expect(during.currentStage).toBe('translating');
    expect(during.activeJobs).toEqual([
      {chapterId, pageIndex: 0, stage: 'translating'},
    ]);

    resolveFetch(
      jsonResponse([[['Hello', 'こんにちは']], null, 'ja']),
    );
    const result = await job;
    expect(result.status).toBe('translated');
    expect(result.bubbles).toHaveLength(1);

    const settled = mangaTranslatorEngine.getEngineState();
    expect(settled.status).toBe('translated');
    expect(settled.activeCount).toBe(0);
    expect(settled.activeJobs).toEqual([]);
    expect(settled.currentPageIndex).toBe(0);
    expect(settled.currentStage).toBeUndefined();
    expect(settled.ocrEngine).toBe('mlKit');
    expect(settled.translateEngine).toBe('googleGtx');
    expect(settled.errorMessage).toBeUndefined();
  });

  it('stays translating when one of two active jobs finishes and never emits translated early', async () => {
    const resolvers: Record<'p1' | 'p2', ((value: any) => void) | undefined> = {
      p1: undefined,
      p2: undefined,
    };
    (NativeModules as any).VegaMangaOcr = {
      recognizeTextAndColors: jest.fn(
        (source: string) =>
          new Promise(resolve => {
            if (String(source).includes('p2')) resolvers.p2 = resolve;
            else resolvers.p1 = resolve;
          }),
      ),
    };
    const chapterId = `life-concurrent-${Date.now()}-${Math.random()}`;
    const emitted: string[] = [];
    const unsubscribe = mangaTranslatorEngine.subscribeEngineState(state => {
      emitted.push(state.status);
    });

    const job1 = mangaTranslatorEngine.translatePage(
      chapterId,
      1,
      'https://example.com/p1.jpg',
      1000,
      1500,
      'auto',
    );
    const job2 = mangaTranslatorEngine.translatePage(
      chapterId,
      2,
      'https://example.com/p2.jpg',
      1000,
      1500,
      'auto',
    );
    await wait(90);
    expect(mangaTranslatorEngine.getEngineState().activeCount).toBe(2);
    expect(mangaTranslatorEngine.getEngineState().activeJobs).toHaveLength(2);

    emitted.length = 0;
    resolvers.p1!({width: 1000, height: 1500, scriptUsed: 'japanese', lines: []});
    const first = await job1;
    await wait(10);

    expect(first.status).toBe('empty');
    const middle = mangaTranslatorEngine.getEngineState();
    expect(middle.status).toBe('translating');
    expect(middle.activeCount).toBe(1);
    expect(middle.activeJobs).toEqual([
      {chapterId, pageIndex: 2, stage: 'ocr'},
    ]);
    expect(emitted).not.toContain('translated');

    mangaTranslatorEngine.cancelChapterTranslations(chapterId);
    resolvers.p2!({width: 1000, height: 1500, scriptUsed: 'japanese', lines: []});
    const second = await job2;
    expect(second.aborted).toBe(true);
    expect(mangaTranslatorEngine.getEngineState().status).toBe('idle');
    unsubscribe();
  });
});
