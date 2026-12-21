import {
  analyzeText,
  isLikelyRomaji,
  needsTitleTranslationText,
  shouldTranslateText,
  toGoogleLangCode,
  toOcrSpaceLangCode,
  resolveMyMemorySourceLang,
  ocrSpaceLanguageAttempts,
} from '../src/lib/translator/textLanguage';
import {
  applyRomajiCandidate,
  buildRomajiInputToolsUrl,
  getRomajiWords,
} from '../src/lib/translator/romajiSupport';
import {
  fitFontSizeToBox,
  mapImageBoxToOverlay,
  resolveBubbleMaskLayout,
  resolveFontStyle,
  estimateWrappedLines,
} from '../src/lib/translator/overlayLayout';

describe('Translator language detection audit', () => {
  const englishUntouched = [
    'Hello, how are you?',
    'I love you',
    'What are you doing?',
    'Please stop!',
    'This manga is very interesting',
    'Secret Family Story',
    'No problem',
    'Sore throat',
    'That is my book',
    'Are you okay?',
    'I went to the café',
    'Wait... what?',
    'Hmm...',
    'Ah!',
    'GYAAAAH!',
    '2026',
    '...!?',
    'One Piece',
    'Chapter 42',
    'He is a good friend',
    'Do you want to go to school?',
    'No way',
    'I am a teacher',
    'Game over',
  ];

  it.each(englishUntouched)('leaves English untouched: %s', text => {
    expect(shouldTranslateText(text, 'auto')).toBe(false);
  });

  it.each([
    'Hello, how are you?',
    'I love you',
    'What are you doing?',
    'Secret Family Story',
    'That is my book',
  ])('recognizes clear English: %s', text => {
    expect(analyzeText(text, 'auto').isEnglish).toBe(true);
  });

  const foreignTexts = [
    'こんにちは世界',
    '学校',
    '何をしているの？',
    '안녕하세요',
    '你好世界',
    'Привет мир',
    'مرحبا بالعالم',
    'สวัสดีครับ',
    'Hola, ¿cómo estás?',
    'Te amo mucho',
    'Je t’aime',
    'Bonjour, comment allez-vous ?',
    'Ich liebe dich',
    'Aku cinta kamu',
    'Olá, como você está?',
    'Ciao, come stai?',
  ];

  it.each(foreignTexts)('translates foreign text: %s', text => {
    expect(shouldTranslateText(text, 'auto')).toBe(true);
  });

  const romajiTexts = [
    'Ohayou gozaimasu',
    'Daisuke da yo',
    'Kore wa nan desu ka',
    'Ore wa kaizoku ou ni naru otoko da',
    'Watashi wa sensei desu',
    'Nani wo shite iru no?',
    'Yamete kudasai',
    'Kono manga wa totemo omoshiroi desu',
    'Himitsu no Kazoku Monogatari',
    'Tadaima, okaeri nasai',
    'Kami wo kiru',
  ];

  it.each(romajiTexts)('detects romaji: %s', text => {
    expect(isLikelyRomaji(text)).toBe(true);
    const analysis = analyzeText(text, 'auto');
    expect(analysis.isRomaji).toBe(true);
    expect(shouldTranslateText(text, 'auto')).toBe(true);
  });

  it('does not treat explicit non-English source as blanket permission to translate English', () => {
    expect(shouldTranslateText('Hello, how are you?', 'es')).toBe(false);
    expect(shouldTranslateText('I love you', 'ja')).toBe(false);
    expect(shouldTranslateText('Hola, ¿cómo estás?', 'auto')).toBe(true);
  });

  it('handles title language detection without translating natural English', () => {
    expect(needsTitleTranslationText('Himitsu no Kazoku Monogatari')).toBe(true);
    expect(needsTitleTranslationText('秘密の家族物語')).toBe(true);
    expect(needsTitleTranslationText('Secret Family Story')).toBe(false);
    expect(needsTitleTranslationText('One Piece')).toBe(false);
  });

  it('maps language codes consistently', () => {
    expect(toGoogleLangCode('jpn')).toBe('ja');
    expect(toGoogleLangCode('zh')).toBe('zh-CN');
    expect(toGoogleLangCode('zh-CN')).toBe('zh-CN');
    expect(toGoogleLangCode('zh-TW')).toBe('zh-TW');
    expect(toGoogleLangCode('eng')).toBe('en');
    expect(toOcrSpaceLangCode('ja')).toBe('jpn');
    expect(toOcrSpaceLangCode('zh')).toBe('chs');
    expect(toOcrSpaceLangCode('zh-CN')).toBe('chs');
    expect(toOcrSpaceLangCode('zh-TW')).toBe('cht');
  });

  it('resolves a concrete MyMemory source language, including English', () => {
    expect(resolveMyMemorySourceLang('I love you', 'auto')).toBe('en');
    expect(resolveMyMemorySourceLang('こんにちは', 'auto')).toBe('ja');
    expect(resolveMyMemorySourceLang('Привет', 'auto')).toBe('ru');
    expect(resolveMyMemorySourceLang('안녕하세요', 'auto')).toBe('ko');
    expect(resolveMyMemorySourceLang('Hola amigo', 'auto')).toBe('es');
    expect(resolveMyMemorySourceLang('Kore wa nan desu ka', 'auto')).toBe('ja');
    expect(resolveMyMemorySourceLang('I love you', 'fr')).toBe('fr');
  });

  it('orders OCR.space auto language attempts across scripts', () => {
    expect(ocrSpaceLanguageAttempts('auto', 0)).toBe('jpn');
    expect(ocrSpaceLanguageAttempts('auto', 1)).toBe('kor');
    expect(ocrSpaceLanguageAttempts('auto', 2)).toBe('chs');
    expect(ocrSpaceLanguageAttempts('auto', 3)).toBe('eng');
    expect(ocrSpaceLanguageAttempts('auto', 99)).toBe('eng');
    expect(ocrSpaceLanguageAttempts('ko', 0)).toBe('kor');
    expect(ocrSpaceLanguageAttempts('ko', 1)).toBe('eng');
    expect(ocrSpaceLanguageAttempts('eng', 1)).toBe('jpn');
  });
});

describe('Romaji conversion helpers', () => {
  it('builds an Input Tools URL', () => {
    const url = buildRomajiInputToolsUrl(['Kore', 'wa', 'nan'], 'ja');
    expect(url).toContain('inputtools.google.com/request');
    expect(url).toContain('itc=ja-t-i0-und');
    expect(url).toContain('text=Kore%20wa%20nan');
  });

  it('overrides grammatical particles with kana and preserves punctuation', () => {
    const result = applyRomajiCandidate(
      'Kore wa nan desu ka',
      'これ 和 難 です 化',
    );
    expect(result).toBe('これ は 何 です か');
    expect(getRomajiWords("Don't stop, Daisuke!")).toEqual(["Don't", 'stop', 'Daisuke']);
  });

  it('rejects mismatched candidates', () => {
    expect(applyRomajiCandidate('Kore wa nan desu ka', 'これ は')).toBeNull();
  });
});

describe('Overlay geometry and font fitting', () => {
  it('maps boxes without distortion in fill mode', () => {
    const mapped = mapImageBoxToOverlay(
      {xRatio: 0.25, yRatio: 0.5, wRatio: 0.5, hRatio: 0.25},
      400,
      800,
      {contentFit: 'fill'},
    );
    expect(mapped.left).toBeCloseTo(100);
    expect(mapped.top).toBeCloseTo(400);
    expect(mapped.width).toBeCloseTo(200);
    expect(mapped.height).toBeCloseTo(200);
  });

  it('accounts for cover-crop in full-screen mode', () => {
    // 1:2 portrait image in a square frame is width-matched; height = 800
    // and the top/bottom 200px are cropped out.
    const mapped = mapImageBoxToOverlay(
      {xRatio: 0, yRatio: 0, wRatio: 1, hRatio: 1},
      400,
      400,
      {contentFit: 'cover', imageAspectRatio: 0.5},
    );
    expect(mapped.width).toBeCloseTo(400);
    expect(mapped.left).toBeCloseTo(0);
    expect(mapped.height).toBeCloseTo(800);
    expect(mapped.top).toBeCloseTo(-200);

    // 2:1 landscape image in a square frame is height-matched; width = 800.
    const landscape = mapImageBoxToOverlay(
      {xRatio: 0, yRatio: 0, wRatio: 0.5, hRatio: 1},
      400,
      400,
      {contentFit: 'cover', imageAspectRatio: 2},
    );
    expect(landscape.width).toBeCloseTo(400);
    expect(landscape.height).toBeCloseTo(400);
    expect(landscape.left).toBeCloseTo(-200);
    expect(landscape.top).toBeCloseTo(0);
  });

  it('accounts for contain letterboxing', () => {
    const mapped = mapImageBoxToOverlay(
      {xRatio: 0, yRatio: 0, wRatio: 0.5, hRatio: 0.5},
      400,
      400,
      {contentFit: 'contain', imageAspectRatio: 0.5},
    );
    expect(mapped.left).toBeCloseTo(100);
    expect(mapped.width).toBeCloseTo(100);
    expect(mapped.height).toBeCloseTo(200);
  });

  it('accounts for the cropWhiteBorders image inset', () => {
    const mapped = mapImageBoxToOverlay(
      {xRatio: 0, yRatio: 0, wRatio: 1, hRatio: 1},
      400,
      600,
      {contentFit: 'fill', imageInset: 4},
    );
    expect(mapped.left).toBeCloseTo(-4);
    expect(mapped.top).toBeCloseTo(-4);
    expect(mapped.width).toBeCloseTo(408);
    expect(mapped.height).toBeCloseTo(608);
  });

  it('keeps the mask tight around the original OCR box', () => {
    const layout = resolveBubbleMaskLayout(
      {xRatio: 0.2, yRatio: 0.3, wRatio: 0.3, hRatio: 0.1},
      1000,
      2000,
      0.02,
      {contentFit: 'fill'},
    );
    expect(layout.mask.width).toBeLessThanOrEqual(300 + 12);
    expect(layout.mask.height).toBeLessThanOrEqual(200 + 12);
    expect(layout.mask.width).toBeGreaterThanOrEqual(300);
    expect(layout.mask.height).toBeGreaterThanOrEqual(200);
  });

  it('shrinks a long translation to fit the original text box', () => {
    const short = fitFontSizeToBox('Hi', 200, 60, 24);
    const long = fitFontSizeToBox(
      'This is a much longer translated sentence that must fit the box',
      200,
      60,
      24,
    );
    expect(short).toBeLessThanOrEqual(24);
    expect(long).toBeLessThan(short);
    expect(long).toBeGreaterThanOrEqual(5);
    expect(estimateWrappedLines('one two three four', 100, 12)).toBeGreaterThan(1);
  });

  it('uses sampled font weights and colors instead of guessing', () => {
    expect(resolveFontStyle('regular', '#ffffff', '#111115').fontWeight).toBe('400');
    expect(resolveFontStyle('bold', '#ffffff', '#222222').fontWeight).toBe('700');
    expect(resolveFontStyle('black', '#ffffff', '#333333').fontWeight).toBe('900');
    expect(resolveFontStyle(undefined, '#101010', undefined).color).toBe('#F8F8FA');
    expect(resolveFontStyle(undefined, '#ffffff', undefined).color).toBe('#111115');
  });
});
