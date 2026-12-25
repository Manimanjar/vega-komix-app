import {
  fitTextBlockToBox,
  mapImageBoxToOverlay,
  measureTextWidth,
  resolveBubbleMaskLayout,
  resolveFontStyle,
  wrapTextToLines,
} from '../src/lib/translator/overlayLayout';
import {mangaTranslatorEngine} from '../src/lib/translator/mangaTranslatorEngine';

describe('Round 2 overlay typography (no mid-word breaks)', () => {
  it('wraps only at spaces and never inserts hyphens', () => {
    const text = 'one two three four five';
    for (const width of [40, 60, 80, 120, 200]) {
      for (const size of [10, 14, 18, 24]) {
        const block = wrapTextToLines(text, width, size);
        const joined = block.lines.join(' ');
        expect(joined).toBe(text);
        expect(block.lines.join('')).not.toContain('-');
        // Every original word must survive intact on a single line.
        const sourceWords = text.split(' ');
        for (const line of block.lines) {
          for (const word of line.split(/\s+/).filter(Boolean)) {
            expect(sourceWords).toContain(word);
          }
        }
      }
    }
  });

  it('reports overflow instead of splitting a word that is wider than the box', () => {
    const word = 'Supercalifragilisticexpialidocious';
    const block = wrapTextToLines(word, 40, 18);
    expect(block.overflow).toBe(true);
    expect(block.lines).toHaveLength(1);
    expect(block.lines[0]).toBe(word);
    expect(wrapTextToLines('hello', 40, 12).overflow).toBe(false);
  });

  it('shrinks the font until the longest word fits, keeping all lines whole', () => {
    const text = 'Extraordinary circumstances require extraordinary measures';
    const width = 140;
    const block = fitTextBlockToBox(text, width, 200, 28);
    expect(block.overflow).toBe(false);
    expect(block.fontSize).toBeLessThan(28);
    expect(block.fontSize).toBeGreaterThanOrEqual(5);
    expect(block.lines.join(' ')).toBe(text);
    for (const line of block.lines) {
      expect(measureTextWidth(line, block.fontSize)).toBeLessThanOrEqual(width + 0.01);
      expect(line.endsWith('-')).toBe(false);
    }
    expect(block.lines.length * block.lineHeight).toBeLessThanOrEqual(200 + 0.01);
  });

  it('allows CJK to break between characters without inserting spaces', () => {
    const block = wrapTextToLines('これは日本語のテストです', 60, 16);
    expect(block.lines.length).toBeGreaterThan(1);
    expect(block.lines.join('')).toBe('これは日本語のテストです');
    expect(block.overflow).toBe(false);
  });

  it('maps black weight to the bold Inter family while keeping weight 900', () => {
    const regular = resolveFontStyle('regular', '#ffffff', '#111115');
    const bold = resolveFontStyle('bold', '#ffffff', '#111115');
    const black = resolveFontStyle('black', '#ffffff', '#111115');
    expect(regular.fontFamily).toBe('Inter_400Regular');
    expect(bold.fontFamily).toBe('Inter_700Bold');
    expect(bold.fontWeight).toBe('700');
    expect(black.fontFamily).toBe('Inter_700Bold');
    expect(black.fontWeight).toBe('900');
  });
});

describe('Round 2 mask coverage and size matching', () => {
  const box = {xRatio: 0.2, yRatio: 0.2, wRatio: 0.3, hRatio: 0.05};
  const W = 1000;
  const H = 1500;

  function expectCoversSource(layout: ReturnType<typeof resolveBubbleMaskLayout>, fit: any) {
    const mapped = mapImageBoxToOverlay(
      box,
      W,
      H,
      fit,
    );
    const mask = layout.mask;
    expect(mask.left).toBeLessThanOrEqual(mapped.left + 0.01);
    expect(mask.top).toBeLessThanOrEqual(mapped.top + 0.01);
    expect(mask.left + mask.width).toBeGreaterThanOrEqual(mapped.left + mapped.width - 0.01);
    expect(mask.top + mask.height).toBeGreaterThanOrEqual(mapped.top + mapped.height - 0.01);
    // Rounded corners may only eat into padding, never into the OCR text box.
    const coveragePad = Math.min(
      mapped.left - mask.left,
      mapped.top - mask.top,
      mask.left + mask.width - (mapped.left + mapped.width),
      mask.top + mask.height - (mapped.top + mapped.height),
    );
    expect(layout.borderRadius).toBeLessThanOrEqual(Math.max(0, coveragePad) + 0.01);
  }

  it('covers the entire original text box with an opaque mask for every fit mode and style', () => {
    for (const fit of [
      {contentFit: 'fill' as const},
      {contentFit: 'contain' as const, imageAspectRatio: 0.5},
      {contentFit: 'cover' as const, imageAspectRatio: 0.5},
      {contentFit: 'fill' as const, imageInset: 4},
    ]) {
      const layout = resolveBubbleMaskLayout(box, W, H, 0.03, {
        ...fit,
        text: 'This translation is much longer than the source text!',
      });
      expectCoversSource(layout, fit);
      expect(layout.mask.width).toBeGreaterThanOrEqual(
        mapImageBoxToOverlay(box, W, H, fit).width,
      );
      expect(layout.mask.height).toBeGreaterThanOrEqual(
        mapImageBoxToOverlay(box, W, H, fit).height,
      );
    }
  });

  it('keeps font size close to the sampled original size for short translations', () => {
    const layout = resolveBubbleMaskLayout(box, W, H, 0.02, {
      contentFit: 'fill',
      text: 'Hi!',
    });
    // Preferred = 0.02 * 1500 = 30px
    expect(layout.fittedFontSize).toBe(30);
    expect(layout.lines).toEqual(['Hi!']);
    expect(layout.needsExpand).toBe(false);
  });

  it('expands the mask before shrinking a long translation into unreadable text', () => {
    const baseMapped = mapImageBoxToOverlay(box, W, H, {contentFit: 'fill'});
    const layout = resolveBubbleMaskLayout(box, W, H, 0.03, {
      contentFit: 'fill',
      text: 'I will never give up on my dream!',
    });
    expect(layout.mask.width).toBeGreaterThan(baseMapped.width);
    expect(layout.mask.height).toBeGreaterThan(baseMapped.height);
    expect(layout.fittedFontSize).toBeGreaterThanOrEqual(18);
    expect(layout.fittedFontSize).toBeLessThanOrEqual(45);
    expect(layout.lines.length).toBeGreaterThan(1);
    // Reassembling wrapped lines recovers the exact sentence (whole words only).
    expect(layout.lines.join(' ')).toBe('I will never give up on my dream!');
    for (const line of layout.lines) {
      expect(line.endsWith('-')).toBe(false);
      expect(measureTextWidth(line, layout.fittedFontSize, 'regular')).toBeLessThanOrEqual(
        layout.mask.width - 1.5,
      );
    }
    expect(layout.lines.length * layout.lineHeight).toBeLessThanOrEqual(
      layout.mask.height - 1.5,
    );
  });

  it('never lets text overflow the mask for a single very long word', () => {
    const layout = resolveBubbleMaskLayout(box, W, H, 0.03, {
      contentFit: 'fill',
      text: 'Pneumonoultramicroscopicsilicovolcanoconiosis',
    });
    expect(layout.lines).toHaveLength(1);
    expect(layout.lines[0]).toBe('Pneumonoultramicroscopicsilicovolcanoconiosis');
    expect(measureTextWidth(layout.lines[0], layout.fittedFontSize)).toBeLessThanOrEqual(
      layout.mask.width - 1.5,
    );
  });

  it('handles vertical Japanese source columns by widening the horizontal mask', () => {
    const verticalBox = {xRatio: 0.5, yRatio: 0.2, wRatio: 0.04, hRatio: 0.25};
    const layout = resolveBubbleMaskLayout(verticalBox, 800, 1200, 0.028, {
      contentFit: 'fill',
      isVertical: true,
      text: 'I understand how you feel.',
    });
    const mapped = mapImageBoxToOverlay(verticalBox, 800, 1200, {contentFit: 'fill'});
    expect(layout.mask.width).toBeGreaterThan(mapped.width);
    expect(layout.mask.left).toBeLessThanOrEqual(mapped.left + 0.01);
    expect(layout.mask.left + layout.mask.width).toBeGreaterThanOrEqual(
      mapped.left + mapped.width - 0.01,
    );
    expect(layout.lines.join(' ')).toBe('I understand how you feel.');
    expect(layout.fittedFontSize).toBeGreaterThanOrEqual(8);
  });
});

describe('Round 2 adaptive bubble clustering', () => {
  it('does not merge two separate bubbles on a very tall webtoon strip', () => {
    const strip = {width: 800, height: 12000};
    const lines = [
      {text: '第一の台詞', box: {xRatio: 0.2, yRatio: 0.1, wRatio: 0.5, hRatio: 0.003}},
      {text: '第二の台詞', box: {xRatio: 0.2, yRatio: 0.11, wRatio: 0.5, hRatio: 0.003}},
    ];
    // 0.01 * 12000 = 120px apart: separate bubbles.
    const separate = mangaTranslatorEngine.clusterLinesIntoSpeechBubbles(lines, strip);
    expect(separate).toHaveLength(2);
  });

  it('still merges lines of one webtoon bubble (small gap)', () => {
    const strip = {width: 800, height: 12000};
    const lines = [
      {text: 'Hello there', box: {xRatio: 0.15, yRatio: 0.1, wRatio: 0.4, hRatio: 0.003}},
      {text: 'general', box: {xRatio: 0.2, yRatio: 0.1035, wRatio: 0.2, hRatio: 0.003}},
    ];
    // Gap = 0.0005 * 12000 = 6px; centered shorter line must join the bubble.
    const merged = mangaTranslatorEngine.clusterLinesIntoSpeechBubbles(lines, strip);
    expect(merged).toHaveLength(1);
    expect(merged[0].text).toBe('Hello there general');
  });

  it('merges slanted/curved nearby fragments into one bubble in reading order', () => {
    const page = {width: 1000, height: 1500};
    const lines = [
      {text: '俺は', box: {xRatio: 0.8, yRatio: 0.105, wRatio: 0.05, hRatio: 0.07}, isVertical: true},
      {text: '海賊王に', box: {xRatio: 0.74, yRatio: 0.1, wRatio: 0.05, hRatio: 0.085}, isVertical: true},
      {text: 'なる！', box: {xRatio: 0.68, yRatio: 0.115, wRatio: 0.05, hRatio: 0.07}, isVertical: true},
    ];
    const merged = mangaTranslatorEngine.clusterLinesIntoSpeechBubbles(lines, page);
    expect(merged).toHaveLength(1);
    expect(merged[0].text).toBe('俺は海賊王になる！');
    expect(merged[0].isVertical).toBe(true);
  });

  it('does not merge two speech bubbles that sit side by side', () => {
    const page = {width: 1000, height: 1500};
    const lines = [
      {text: 'Hello there', box: {xRatio: 0.08, yRatio: 0.2, wRatio: 0.28, hRatio: 0.03}},
      {text: 'Hi yourself', box: {xRatio: 0.55, yRatio: 0.2, wRatio: 0.28, hRatio: 0.03}},
    ];
    const merged = mangaTranslatorEngine.clusterLinesIntoSpeechBubbles(lines, page);
    expect(merged).toHaveLength(2);
  });

  it('attaches a tiny isolated recognized fragment to its nearby bubble', () => {
    const page = {width: 1000, height: 1500};
    const lines = [
      {text: 'これは', box: {xRatio: 0.2, yRatio: 0.2, wRatio: 0.3, hRatio: 0.035}},
      {text: '何', box: {xRatio: 0.51, yRatio: 0.2, wRatio: 0.045, hRatio: 0.04}},
    ];
    const merged = mangaTranslatorEngine.clusterLinesIntoSpeechBubbles(lines, page);
    expect(merged).toHaveLength(1);
    expect(merged[0].text).toBe('これは何');
  });

  it('keeps different font sizes and dark/light bubble styles separate', () => {
    const page = {width: 1000, height: 1500};
    const lines = [
      {
        text: 'こんにちは',
        box: {xRatio: 0.2, yRatio: 0.2, wRatio: 0.3, hRatio: 0.03},
        fontRatio: 0.02,
        bgColor: '#ffffff',
      },
      {
        text: 'ドン',
        box: {xRatio: 0.21, yRatio: 0.231, wRatio: 0.3, hRatio: 0.06},
        fontRatio: 0.04,
        bgColor: '#ffffff',
      },
      {
        text: 'さようなら',
        box: {xRatio: 0.2, yRatio: 0.27, wRatio: 0.3, hRatio: 0.03},
        fontRatio: 0.02,
        bgColor: '#111111',
      },
    ];
    const merged = mangaTranslatorEngine.clusterLinesIntoSpeechBubbles(lines, page);
    expect(merged).toHaveLength(3);
  });
});
