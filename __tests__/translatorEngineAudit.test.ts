import {NativeModules} from 'react-native';
import axios from 'axios';
import {mangaTranslatorEngine} from '../src/lib/translator/mangaTranslatorEngine';
import {settingsStorage} from '../src/lib/storage';

function jsonResponse(body: any) {
  return Promise.resolve({
    ok: true,
    status: 200,
    json: async () => body,
  } as any);
}

describe('Translator engine pipeline audit', () => {
  const originalFetch = global.fetch;
  let fetchMock: jest.Mock;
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
    fetchMock = jest.fn();
    (global as any).fetch = fetchMock;
  });

  afterEach(() => {
    (global as any).fetch = originalFetch;
    settingsStorage.setTranslationTargetLang(prevTarget);
    settingsStorage.setTranslationSourceLang(prevSource);
    settingsStorage.setTranslationEngine(prevEngine);
    settingsStorage.setOcrSpaceApiKey(prevOcrKey);
    settingsStorage.setCloudOcrFallbackEnabled(prevCloudFallback);
  });

  const bubble = (text: string) => ({
    text,
    box: {xRatio: 0.1, yRatio: 0.1, wRatio: 0.5, hRatio: 0.1},
  });

  it('leaves English untouched without any network request', async () => {
    const result = await mangaTranslatorEngine.translateBubblesUncensored([
      bubble('Hello, how are you?'),
      bubble('Secret Family Story'),
      bubble('...!?'),
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.map(r => r.text)).toEqual([
      'Hello, how are you?',
      'Secret Family Story',
      '...!?',
    ]);
    expect(result.every(r => !r.failed)).toBe(true);
  });

  it('translates Japanese through batched GTX into the configured target language', async () => {
    settingsStorage.setTranslationTargetLang('es');
    fetchMock.mockImplementation((url: string) => {
      const q = decodeURIComponent(new URL(url).searchParams.get('q') || '');
      const lines = q.split('\n');
      const translated = lines.map((line, i) => `ES:${line}:${i}`).join('\n');
      return jsonResponse([[[translated, q]], null, 'ja']);
    });
    const result = await mangaTranslatorEngine.translateBubblesUncensored([
      bubble('こんにちは'),
      bubble('ありがとう'),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const url = new URL(fetchMock.mock.calls[0][0]);
    expect(url.hostname).toContain('translate.googleapis.com');
    expect(url.searchParams.get('tl')).toBe('es');
    expect(url.searchParams.get('sl')).toBe('ja');
    expect(result.map(r => r.text)).toEqual(['ES:こんにちは:0', 'ES:ありがとう:1']);
    expect(result.every(r => !r.failed && r.engineUsed === 'googleGtx')).toBe(true);
  });

  it('converts romaji via Input Tools before translating with GTX', async () => {
    fetchMock.mockImplementation((url: string) => {
      if (url.includes('inputtools.google.com')) {
        return jsonResponse([
          'success',
          [['Kore wa nan desu ka', ['これ は 何 です か', 'これ は なん です か']]],
        ]);
      }
      return jsonResponse([[['What is this?', 'これ は 何 です か']], null, 'ja']);
    });
    const result = await mangaTranslatorEngine.translateBubblesUncensored([
      bubble('Kore wa nan desu ka'),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const inputToolsUrl = fetchMock.mock.calls[0][0];
    expect(inputToolsUrl).toContain('inputtools.google.com');
    const gtxUrl = new URL(fetchMock.mock.calls[1][0]);
    expect(gtxUrl.searchParams.get('q')).toBe('これ は 何 です か');
    expect(gtxUrl.searchParams.get('sl')).toBe('ja');
    expect(gtxUrl.searchParams.get('tl')).toBe('en');
    expect(result[0].text).toBe('What is this?');
    expect(result[0].isRomaji).toBe(true);
    expect(result[0].failed).toBe(false);
  });

  it('returns the kana conversion directly when targeting Japanese', async () => {
    settingsStorage.setTranslationTargetLang('ja');
    fetchMock.mockImplementation((url: string) => {
      if (url.includes('inputtools.google.com')) {
        return jsonResponse([
          'success',
          [['Ohayou gozaimasu', ['おはよう ございます']]],
        ]);
      }
      throw new Error('GTX should not be called for romaji -> Japanese');
    });
    const result = await mangaTranslatorEngine.translateBubblesUncensored([
      bubble('Ohayou gozaimasu'),
    ]);
    expect(result[0].text).toBe('おはよう ございます');
    expect(result[0].isRomaji).toBe(true);
    expect(result[0].failed).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('translates English lines when the target language is not English', async () => {
    settingsStorage.setTranslationTargetLang('es');
    fetchMock.mockImplementation((url: string) => {
      const gtx = new URL(url);
      return jsonResponse([[['Te quiero', gtx.searchParams.get('q')]], null, 'en']);
    });
    const result = await mangaTranslatorEngine.translateBubblesUncensored([
      bubble('I love you'),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const url = new URL(fetchMock.mock.calls[0][0]);
    expect(url.searchParams.get('tl')).toBe('es');
    expect(url.searchParams.get('sl')).toBe('en');
    expect(result[0].text).toBe('Te quiero');
    expect(result[0].failed).toBe(false);
  });

  it('marks items failed (never silently successful) when every provider fails', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));
    const result = await mangaTranslatorEngine.translateBubblesUncensored([
      bubble('こんにちは'),
    ]);
    expect(result[0].failed).toBe(true);
    expect(result[0].text).toBe('こんにちは');
    // GTX, clients5 mirror and MyMemory are each attempted.
    expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(3);
  });

  it('invalidates cached pages when target or source language changes', () => {
    const chapterId = `audit-chapter-${Date.now()}-${Math.random()}`;
    settingsStorage.setTranslationTargetLang('en');
    mangaTranslatorEngine.savePageTranslation({
      chapterId,
      pageIndex: 0,
      bubbles: [],
      timestamp: 123,
      status: 'empty',
      sourceLang: 'auto',
      targetLang: 'en',
    });
    expect(mangaTranslatorEngine.getCachedPageTranslation(chapterId, 0)).not.toBeNull();
    settingsStorage.setTranslationTargetLang('fr');
    expect(mangaTranslatorEngine.getCachedPageTranslation(chapterId, 0)).toBeNull();
    settingsStorage.setTranslationTargetLang('en');
    settingsStorage.setTranslationSourceLang('ja');
    expect(mangaTranslatorEngine.getCachedPageTranslation(chapterId, 0)).toBeNull();
  });

  it('tests the legacy shouldTranslateBubble helper with English and foreign text', () => {
    expect(mangaTranslatorEngine.shouldTranslateBubble('I love you', 'auto')).toBe(false);
    expect(mangaTranslatorEngine.shouldTranslateBubble('Hola amigo', 'auto')).toBe(true);
    expect(mangaTranslatorEngine.shouldTranslateBubble('Yamete kudasai', 'auto')).toBe(true);
  });

  it('does not force an English line through a foreign configured source language', async () => {
    settingsStorage.setTranslationTargetLang('es');
    settingsStorage.setTranslationSourceLang('ja');
    fetchMock.mockImplementation((_url: string) => {
      return jsonResponse([[['Te quiero', 'I love you']], null, 'en']);
    });
    const result = await mangaTranslatorEngine.translateBubblesUncensored([
      bubble('I love you'),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const url = new URL(fetchMock.mock.calls[0][0]);
    expect(url.searchParams.get('sl')).toBe('en');
    expect(url.searchParams.get('tl')).toBe('es');
    expect(result[0].text).toBe('Te quiero');
    expect(result[0].failed).toBe(false);
  });

  it('uses MyMemory with an English source when GTX and clients5 are unavailable', async () => {
    settingsStorage.setTranslationTargetLang('es');
    fetchMock.mockImplementation((url: string) => {
      if (url.includes('mymemory.translated.net')) {
        return jsonResponse({
          responseStatus: 200,
          responseData: {translatedText: 'Te quiero'},
        });
      }
      return Promise.reject(new Error('unavailable'));
    });
    const result = await mangaTranslatorEngine.translateBubblesUncensored([
      bubble('I love you'),
    ]);
    const mmCall = fetchMock.mock.calls
      .map(c => String(c[0]))
      .find(u => u.includes('mymemory.translated.net'));
    expect(mmCall).toBeDefined();
    expect(decodeURIComponent(mmCall!)).toContain('langpair=en|es');
    expect(result[0].text).toBe('Te quiero');
    expect(result[0].failed).toBe(false);
  });

  it('reuses the learned chapter script hint on later pages', async () => {
    const originalNative = (NativeModules as any).VegaMangaOcr;
    const seenHints: string[] = [];
    (NativeModules as any).VegaMangaOcr = {
      recognizeTextAndColors: jest.fn(async (_source: string, hint: string) => {
        seenHints.push(hint);
        return {
          width: 1000,
          height: 1500,
          scriptUsed: 'japanese',
          lines: [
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
          ],
        };
      }),
    };
    fetchMock.mockImplementation(() =>
      jsonResponse([[['Hello', 'こんにちは']], null, 'ja']),
    );
    try {
      const chapterId = `hint-${Date.now()}-${Math.random()}`;
      const first = await mangaTranslatorEngine.translatePage(
        chapterId,
        0,
        'https://example.com/hint-1.jpg',
        1000,
        1500,
        'auto',
      );
      const second = await mangaTranslatorEngine.translatePage(
        chapterId,
        1,
        'https://example.com/hint-2.jpg',
        1000,
        1500,
        'auto',
      );
      expect(first.status).toBe('translated');
      expect(second.status).toBe('translated');
      expect(seenHints).toEqual(['auto', 'jpn']);
    } finally {
      (NativeModules as any).VegaMangaOcr = originalNative;
    }
  });

  it('uses a batched clients5 multi-q request when GTX batch output loses lines', async () => {
    fetchMock.mockImplementation((url: string) => {
      if (url.includes('clients5.google.com')) {
        return jsonResponse(['Line one', 'Line two']);
      }
      // GTX collapsed both lines into one line -> split length mismatch.
      return jsonResponse([[['Merged line', 'こんにちは\nありがとう']], null, 'ja']);
    });
    const result = await mangaTranslatorEngine.translateBubblesUncensored([
      bubble('こんにちは'),
      bubble('ありがとう'),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const clients5Url = new URL(fetchMock.mock.calls[1][0]);
    expect(clients5Url.hostname).toContain('clients5.google.com');
    expect(clients5Url.searchParams.getAll('q')).toEqual(['こんにちは', 'ありがとう']);
    expect(result.map(r => r.text)).toEqual(['Line one', 'Line two']);
    expect(result.every(r => !r.failed && r.engineUsed === 'googleGtx')).toBe(true);
  });

  it('converts multiple romaji lines concurrently before batching GTX', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes('inputtools.google.com')) {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise(resolve => setTimeout(resolve, 25));
        inFlight--;
        return jsonResponse([
          'success',
          [['Kore wa nan desu ka', ['これ は 何 です か', 'これ は なん です か']]],
        ]);
      }
      const q = decodeURIComponent(new URL(url).searchParams.get('q') || '');
      return jsonResponse([[['What is this?\nGood morning', q]], null, 'ja']);
    });
    const result = await mangaTranslatorEngine.translateBubblesUncensored([
      bubble('Watashi wa sensei desu'),
      bubble('Nani wo shite iru no'),
    ]);
    const inputToolsCalls = fetchMock.mock.calls.filter(c =>
      String(c[0]).includes('inputtools.google.com'),
    );
    expect(inputToolsCalls).toHaveLength(2);
    expect(maxInFlight).toBeGreaterThanOrEqual(2);
    expect(result.map(r => r.text)).toEqual(['What is this?', 'Good morning']);
    expect(result.every(r => r.isRomaji && !r.failed)).toBe(true);
  });

  it('falls back to OCR.space across languages on empty results and maps compressed dims', async () => {
    settingsStorage.setTranslationEngine('ocrSpaceAuto');
    settingsStorage.setCloudOcrFallbackEnabled(true);
    settingsStorage.setOcrSpaceApiKey('test-ocr-space-key');
    const originalNative = (NativeModules as any).VegaMangaOcr;
    (NativeModules as any).VegaMangaOcr = {
      compressImageForOcr: jest.fn().mockResolvedValue({
        base64: 'ZmFrZQ==',
        width: 400,
        height: 600,
      }),
    };
    const postSpy = jest.spyOn(axios, 'post').mockImplementation(async (_url, body: any) => {
      const params = new URLSearchParams(String(body));
      const language = params.get('language');
      if (language !== 'eng') {
        return {
          data: {
            IsErroredOnProcessing: false,
            ParsedResults: [{TextOverlay: {Lines: []}}],
          },
        } as any;
      }
      return {
        data: {
          IsErroredOnProcessing: false,
          ParsedResults: [
            {
              TextOverlay: {
                Lines: [
                  {
                    LineText: 'Привет мир',
                    Words: [
                      {Left: 100, Top: 150, Width: 100, Height: 30},
                    ],
                  },
                ],
              },
            },
          ],
        },
      } as any;
    });
    fetchMock.mockImplementation(() =>
      jsonResponse([[['Hello world', 'Привет мир']], null, 'ru']),
    );
    try {
      const chapterId = `ocr-audit-${Date.now()}-${Math.random()}`;
      const result = await mangaTranslatorEngine.translatePage(
        chapterId,
        0,
        'https://example.com/page.jpg',
        2000,
        3000,
        'auto',
      );
      expect(postSpy).toHaveBeenCalledTimes(4);
      const languages = postSpy.mock.calls.map(call =>
        new URLSearchParams(String(call[1])).get('language'),
      );
      expect(languages).toEqual(['jpn', 'kor', 'chs', 'eng']);
      expect(result.status).toBe('translated');
      expect(result.ocrEngine).toBe('ocrSpace');
      expect(result.bubbles).toHaveLength(1);
      // Ratios use the uploaded compressed 400x600 bitmap, not 2000x3000.
      expect(result.bubbles[0].box.xRatio).toBeCloseTo(0.25);
      expect(result.bubbles[0].box.yRatio).toBeCloseTo(0.25);
      expect(result.bubbles[0].box.wRatio).toBeCloseTo(0.25);
      expect(result.bubbles[0].box.hRatio).toBeCloseTo(0.05);
      expect(result.bubbles[0].translatedText).toBe('Hello world');
    } finally {
      postSpy.mockRestore();
      (NativeModules as any).VegaMangaOcr = originalNative;
    }
  });
});
