import type {BoundingBoxRatio, BubbleFontWeight} from './mangaTranslatorEngine';

export interface OverlayLayoutOptions {
  /** How expo-image fits the bitmap inside the overlay frame. */
  contentFit?: 'contain' | 'cover' | 'fill';
  /** Natural image aspect ratio (width / height), when known. */
  imageAspectRatio?: number;
  /** Extra pixels around the frame (e.g. cropWhiteBorders margin: -4). */
  imageInset?: number;
  /** True when the OCR line runs vertically (Japanese 縦書き). */
  isVertical?: boolean;
  /** Translated text, used to decide whether the mask needs widening. */
  text?: string;
  /** Sampled weight of the original text, used for conservative measuring. */
  fontWeight?: BubbleFontWeight;
}

export interface OverlayBoxLayout {
  left: number;
  top: number;
  width: number;
  height: number;
  /** Pixel height of the displayed bitmap (before crop), used for font sizing. */
  displayedHeight: number;
  /** Left edge of the displayed bitmap inside the overlay frame. */
  displayLeft: number;
  /** Top edge of the displayed bitmap inside the overlay frame. */
  displayTop: number;
  /** Pixel width of the displayed bitmap inside the overlay frame. */
  displayWidth: number;
}

export const MIN_READABLE_FONT_SIZE = 10;
export const LINE_HEIGHT_FACTOR = 1.18;

/** How far a translation mask may grow around the OCR text box. */
const VERTICAL_MAX_WIDTH_EXPANSION = 2.2;
const VERTICAL_MAX_HEIGHT_EXPANSION = 1.3;
const HORIZONTAL_MAX_WIDTH_EXPANSION = 1.55;
const HORIZONTAL_MAX_HEIGHT_EXPANSION = 1.85;
const EXPANSION_STEPS = 6;

export type BubbleMaskShape = 'rounded' | 'capsule' | 'ellipse';

/**
 * Map an OCR box (ratios of the original bitmap) onto the rendered overlay
 * frame, taking `contain`/`cover` letterboxing or cropping into account.
 */
export function mapImageBoxToOverlay(
  box: BoundingBoxRatio,
  renderedWidth: number,
  renderedHeight: number,
  options: OverlayLayoutOptions = {},
): OverlayBoxLayout {
  const inset = Math.max(0, options.imageInset || 0);
  const frameW = Math.max(0, renderedWidth + inset * 2);
  const frameH = Math.max(0, renderedHeight + inset * 2);
  const aspect =
    options.imageAspectRatio && options.imageAspectRatio > 0
      ? options.imageAspectRatio
      : frameW / Math.max(frameH, 1);
  const fit = options.contentFit || 'fill';

  let displayW = frameW;
  let displayH = frameH;
  if (fit === 'contain') {
    if (frameW / Math.max(frameH, 1) > aspect) {
      displayH = frameH;
      displayW = frameH * aspect;
    } else {
      displayW = frameW;
      displayH = frameW / aspect;
    }
  } else if (fit === 'cover') {
    if (frameW / Math.max(frameH, 1) > aspect) {
      displayW = frameW;
      displayH = frameW / aspect;
    } else {
      displayH = frameH;
      displayW = frameH * aspect;
    }
  }
  const offsetX = (frameW - displayW) / 2 - inset;
  const offsetY = (frameH - displayH) / 2 - inset;

  const x = Math.max(0, Math.min(1, box.xRatio || 0));
  const y = Math.max(0, Math.min(1, box.yRatio || 0));
  const w = Math.max(0, Math.min(1 - x, box.wRatio || 0));
  const h = Math.max(0, Math.min(1 - y, box.hRatio || 0));

  return {
    left: offsetX + x * displayW,
    top: offsetY + y * displayH,
    width: w * displayW,
    height: h * displayH,
    displayedHeight: displayH,
    displayLeft: offsetX,
    displayTop: offsetY,
    displayWidth: displayW,
  };
}

function isWideChar(code: number): boolean {
  return (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe6f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6)
  );
}

export function averageGlyphWidthFactor(text: string): number {
  let total = 0;
  let count = 0;
  for (const ch of text || '') {
    const code = ch.codePointAt(0) || 0;
    total += estimateCharWidthFactor(ch, code);
    count++;
  }
  if (count === 0) return 0.55;
  return total / count;
}

function estimateCharWidthFactor(ch: string, code: number): number {
  if (isWideChar(code)) return 1.0;
  if (ch === ' ') return 0.28;
  if (code < 0x20 || code === 0xa0) return 0;
  // Narrow Latin glyphs
  if ("iIl1.,:;'`|!¡".includes(ch)) return 0.3;
  if ('fjrt()[]{}"-'.includes(ch)) return 0.38;
  // Wide Latin glyphs
  if (/[mwMW]/.test(ch)) return 0.9;
  if (/[A-Z]/.test(ch)) return 0.68;
  if (/[0-9]/.test(ch)) return 0.58;
  return 0.55;
}

function weightWidthMultiplier(weight?: BubbleFontWeight): number {
  if (weight === 'black') return 1.1;
  if (weight === 'bold') return 1.05;
  return 1.0;
}

/**
 * Conservative advance-width estimate for a string in the reader font.
 * Intentionally errs on the wide side so Android never has to break a word
 * behind our back.
 */
export function measureTextWidth(
  text: string,
  fontSize: number,
  fontWeight?: BubbleFontWeight,
): number {
  if (!text || fontSize <= 0) return 0;
  let units = 0;
  for (const ch of text) {
    units += estimateCharWidthFactor(ch, ch.codePointAt(0) || 0);
  }
  return units * fontSize * weightWidthMultiplier(fontWeight);
}

export interface WrappedTextBlock {
  lines: string[];
  /** True when a single unbreakable word is wider than maxWidth. */
  overflow: boolean;
  widestLineWidth: number;
  longestWordWidth: number;
}

const WRAP_TOKEN_REGEX =
  /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|[^\s\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]+|\s+/g;

/**
 * Greedy line breaking that preserves whole words. Latin words (including
 * hyphenated compounds) are never split; only spaces and CJK character
 * boundaries are valid break opportunities. If a single token cannot fit on
 * an empty line, `overflow` is set so the caller can shrink the font instead
 * of slicing the word in half.
 */
export function wrapTextToLines(
  text: string,
  maxWidth: number,
  fontSize: number,
  fontWeight?: BubbleFontWeight,
): WrappedTextBlock {
  const clean = (text || '').replace(/\r/g, '');
  const widthLimit = Math.max(1, maxWidth);
  const lines: string[] = [];
  let overflow = false;
  let widestLineWidth = 0;
  let longestWordWidth = 0;

  const measure = (s: string) => measureTextWidth(s, fontSize, fontWeight);

  if (!clean.trim() || fontSize <= 0) {
    return {lines: [''], overflow: false, widestLineWidth: 0, longestWordWidth: 0};
  }

  for (const paragraph of clean.split('\n')) {
    const trimmed = paragraph.trim();
    if (!trimmed) {
      lines.push('');
      continue;
    }
    const tokens = trimmed.match(WRAP_TOKEN_REGEX) || [];
    let current = '';
    let pendingSpace = false;

    const pushLine = () => {
      const finalLine = current.replace(/\s+$/g, '');
      lines.push(finalLine);
      widestLineWidth = Math.max(widestLineWidth, measure(finalLine));
      current = '';
      pendingSpace = false;
    };

    for (const token of tokens) {
      if (/^\s+$/.test(token)) {
        if (current) pendingSpace = true;
        continue;
      }
      const isCjk = token.length === 1 && isWideChar(token.codePointAt(0) || 0);
      const wordWidth = measure(token);
      if (!isCjk) {
        longestWordWidth = Math.max(longestWordWidth, wordWidth);
      }

      if (!current) {
        current = token;
        if (wordWidth > widthLimit) overflow = true;
        continue;
      }

      const separator = pendingSpace && !isCjkBreakNeeded(current, token) ? ' ' : '';
      const candidate = current + separator + token;
      if (measure(candidate) <= widthLimit) {
        current = candidate;
        pendingSpace = false;
        continue;
      }

      // Start a new line with this token.
      pushLine();
      if (/^[、。，．！？!?.,;:）」』】〉》\]]$/.test(token)) {
        // Keep closing punctuation attached to the previous line when possible.
        const prev = lines.pop();
        if (prev !== undefined) {
          lines.push(prev + token);
          widestLineWidth = Math.max(widestLineWidth, measure(prev + token));
          continue;
        }
      }
      current = token;
      if (wordWidth > widthLimit) overflow = true;
    }
    if (current || lines.length === 0) {
      const finalLine = current.replace(/\s+$/g, '');
      lines.push(finalLine);
      widestLineWidth = Math.max(widestLineWidth, measure(finalLine));
    }
  }

  return {
    lines: lines.length > 0 ? lines : [''],
    overflow,
    widestLineWidth,
    longestWordWidth,
  };
}

function isCjkBreakNeeded(previous: string, next: string): boolean {
  const last = previous.slice(-1);
  const first = next.slice(0, 1);
  const prevCode = last.codePointAt(0) || 0;
  const nextCode = first.codePointAt(0) || 0;
  return isWideChar(prevCode) && isWideChar(nextCode);
}

/** Rough greedy word-wrapping line count for a candidate font size. */
export function estimateWrappedLines(
  text: string,
  maxWidth: number,
  fontSize: number,
  fontWeight?: BubbleFontWeight,
): number {
  return wrapTextToLines(text, maxWidth, fontSize, fontWeight).lines.length;
}

export interface FittedTextBlock {
  fontSize: number;
  lineHeight: number;
  lines: string[];
  overflow: boolean;
}

function blockFits(
  text: string,
  maxWidth: number,
  maxHeight: number,
  fontSize: number,
  fontWeight?: BubbleFontWeight,
): boolean {
  const wrapped = wrapTextToLines(text, maxWidth, fontSize, fontWeight);
  if (wrapped.overflow) return false;
  const lineHeight = Math.max(1, Math.round(fontSize * LINE_HEIGHT_FACTOR));
  return wrapped.lines.length * lineHeight <= maxHeight + 0.01;
}

/**
 * Pick the largest integer font size (<= preferredSize) whose wrapped block
 * fits both dimensions without splitting any word. Always returns a block
 * whose lines were computed for the returned font size.
 */
export function fitTextBlockToBox(
  text: string,
  boxWidth: number,
  boxHeight: number,
  preferredSize: number,
  fontWeight?: BubbleFontWeight,
): FittedTextBlock {
  const width = Math.max(1, boxWidth);
  const height = Math.max(1, boxHeight);
  const maxSize = Math.max(5, Math.floor(preferredSize));
  let best = 5;
  let lo = 5;
  let hi = maxSize;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (blockFits(text, width, height, mid, fontWeight)) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  const wrapped = wrapTextToLines(text, width, best, fontWeight);
  const lineHeight = Math.max(1, Math.round(best * LINE_HEIGHT_FACTOR));
  return {
    fontSize: best,
    lineHeight,
    lines: wrapped.lines,
    overflow: wrapped.overflow,
  };
}

export function fitFontSizeToBox(
  text: string,
  boxWidth: number,
  boxHeight: number,
  preferredSize: number,
  fontWeight?: BubbleFontWeight,
): number {
  return fitTextBlockToBox(text, boxWidth, boxHeight, preferredSize, fontWeight).fontSize;
}

export function detectBubbleMaskShape(
  box: BoundingBoxRatio,
  isVertical?: boolean,
): BubbleMaskShape {
  const w = Math.max(1, box.wRatio || 0);
  const h = Math.max(1, box.hRatio || 0);
  const aspect = w / h;
  if (isVertical || aspect < 0.55) return 'capsule';
  if (aspect > 3.2) return 'rounded';
  if (aspect >= 0.85 && aspect <= 1.18) return 'ellipse';
  return 'rounded';
}

export function resolveMaskBorderRadius(
  width: number,
  height: number,
  shape: BubbleMaskShape,
): number {
  const minSide = Math.max(1, Math.min(width, height));
  if (shape === 'capsule') return Math.min(minSide / 2, 14);
  if (shape === 'ellipse') return Math.min(minSide * 0.42, 18);
  return Math.min(minSide * 0.2, 12);
}

function expansionFactors(maxFactor: number): number[] {
  const factors: number[] = [1];
  if (maxFactor <= 1) return factors;
  for (let i = 1; i <= EXPANSION_STEPS; i++) {
    factors.push(1 + ((maxFactor - 1) * i) / EXPANSION_STEPS);
  }
  return factors;
}

export interface BubbleMaskLayout extends OverlayBoxLayout {
  mask: {left: number; top: number; width: number; height: number};
  preferredFontSize: number;
  fittedFontSize: number;
  lineHeight: number;
  lines: string[];
  needsExpand: boolean;
  maskShape: BubbleMaskShape;
  borderRadius: number;
}

export function resolveBubbleMaskLayout(
  box: BoundingBoxRatio,
  renderedWidth: number,
  renderedHeight: number,
  fontRatio: number | undefined,
  options: OverlayLayoutOptions = {},
): BubbleMaskLayout {
  const mapped = mapImageBoxToOverlay(box, renderedWidth, renderedHeight, options);
  const rawW = Math.max(1, mapped.width);
  const rawH = Math.max(1, mapped.height);

  // Opaque padding around the OCR box hides anti-aliased glyph edges and
  // slanted/curved strokes that overhang their bounding box. Kept within
  // about 6px at normal page sizes so the mask stays tight to the source text.
  const padX = Math.max(1, Math.min(6, Math.round(rawH * 0.12)));
  const padY = Math.max(1, Math.min(6, Math.round(rawH * 0.1)));
  const baseWidth = rawW + padX * 2;
  const baseHeight = rawH + padY * 2;

  const preferred = fontRatio && fontRatio > 0
    ? fontRatio * mapped.displayedHeight
    : Math.min(rawH * 0.78, rawW * 0.7);
  const preferredFontSize = Math.max(6, Math.min(preferred, baseHeight));
  const text = options.text || '';
  const weight = options.fontWeight;
  const isVerticalLike = Boolean(options.isVertical) || rawH > rawW * 1.35;

  // Text is drawn slightly inside the rounded mask so glyph corners never
  // touch the rounded edge.
  const textInsetX = Math.max(1, Math.min(4, Math.round(baseHeight * 0.04)));
  const textInsetY = Math.max(1, Math.min(3, Math.round(baseHeight * 0.04)));

  // Visible region of the overlay frame, intersected with the displayed bitmap.
  const boundsLeft = Math.max(0, mapped.displayLeft);
  const boundsRight = Math.max(
    boundsLeft,
    Math.min(renderedWidth, mapped.displayLeft + mapped.displayWidth),
  );
  const boundsTop = Math.max(0, mapped.displayTop);
  const boundsBottom = Math.max(
    boundsTop,
    Math.min(renderedHeight, mapped.displayTop + mapped.displayedHeight),
  );
  const boundsWidth = Math.max(0, boundsRight - boundsLeft);
  const boundsHeight = Math.max(0, boundsBottom - boundsTop);

  const centerX = mapped.left + rawW / 2;
  const centerY = mapped.top + rawH / 2;

  const placeMask = (width: number, height: number) => {
    const clampedW = boundsWidth > 0 ? Math.min(width, boundsWidth) : width;
    const clampedH = boundsHeight > 0 ? Math.min(height, boundsHeight) : height;
    let left = centerX - clampedW / 2;
    let top = centerY - clampedH / 2;
    if (boundsWidth > 0) {
      left = Math.max(boundsLeft, Math.min(left, boundsRight - clampedW));
    }
    if (boundsHeight > 0) {
      top = Math.max(boundsTop, Math.min(top, boundsBottom - clampedH));
    }
    return {left, top, width: clampedW, height: clampedH};
  };

  const maskedBase = placeMask(baseWidth, baseHeight);
  const maxWidthFactor = isVerticalLike
    ? VERTICAL_MAX_WIDTH_EXPANSION
    : HORIZONTAL_MAX_WIDTH_EXPANSION;
  const maxHeightFactor = isVerticalLike
    ? VERTICAL_MAX_HEIGHT_EXPANSION
    : HORIZONTAL_MAX_HEIGHT_EXPANSION;

  let chosenMask = maskedBase;
  let chosenBlock: FittedTextBlock | null = null;

  if (text.trim()) {
    const widthFactors = expansionFactors(maxWidthFactor);
    const heightFactors = expansionFactors(maxHeightFactor);
    let bestScore: {fontSize: number; area: number; maxFactor: number} | null = null;

    for (const wf of widthFactors) {
      for (const hf of heightFactors) {
        const candidate = placeMask(baseWidth * wf, baseHeight * hf);
        const innerW = Math.max(1, candidate.width - textInsetX * 2);
        const innerH = Math.max(1, candidate.height - textInsetY * 2);
        const block = fitTextBlockToBox(
          text,
          innerW,
          innerH,
          preferredFontSize,
          weight,
        );
        const area = wf * hf;
        const maxFactor = Math.max(wf, hf);
        const better =
          !bestScore ||
          block.fontSize > bestScore.fontSize ||
          (block.fontSize === bestScore.fontSize &&
            (area < bestScore.area - 1e-6 ||
              (Math.abs(area - bestScore.area) <= 1e-6 && maxFactor < bestScore.maxFactor)));
        if (better) {
          bestScore = {fontSize: block.fontSize, area, maxFactor};
          chosenMask = candidate;
          chosenBlock = block;
        }
      }
    }
  }

  // The rounded corners may only cut into padding, never into the OCR text
  // box, so the entire original text area stays covered by the opaque mask.
  const coveragePad = Math.max(
    0,
    Math.min(
      mapped.left - chosenMask.left,
      mapped.top - chosenMask.top,
      chosenMask.left + chosenMask.width - (mapped.left + rawW),
      chosenMask.top + chosenMask.height - (mapped.top + rawH),
    ),
  );
  const maskShape = detectBubbleMaskShape(box, options.isVertical);
  const desiredRadius = resolveMaskBorderRadius(
    chosenMask.width,
    chosenMask.height,
    maskShape,
  );
  const borderRadius = Math.max(0, Math.min(desiredRadius, Math.floor(coveragePad)));

  const finalBlock = chosenBlock || {
    fontSize: Math.max(5, Math.floor(preferredFontSize)),
    lineHeight: Math.max(1, Math.round(Math.max(5, Math.floor(preferredFontSize)) * LINE_HEIGHT_FACTOR)),
    lines: [''],
    overflow: false,
  };
  const fittedFontSize = Math.max(5, Math.floor(finalBlock.fontSize));

  return {
    ...mapped,
    mask: {
      left: chosenMask.left,
      top: chosenMask.top,
      width: chosenMask.width,
      height: chosenMask.height,
    },
    preferredFontSize,
    fittedFontSize,
    lineHeight: finalBlock.lineHeight,
    lines: finalBlock.lines,
    needsExpand: Boolean(text.trim()) && fittedFontSize < MIN_READABLE_FONT_SIZE,
    maskShape,
    borderRadius,
  };
}

function parseHexColor(hex?: string): {r: number; g: number; b: number} | null {
  if (!hex || !/^#[0-9a-fA-F]{6}$/.test(hex)) return null;
  return {
    r: parseInt(hex.slice(1, 3), 16),
    g: parseInt(hex.slice(3, 5), 16),
    b: parseInt(hex.slice(5, 7), 16),
  };
}

export function contrastRatio(colorA?: string, colorB?: string): number {
  const a = parseHexColor(colorA);
  const b = parseHexColor(colorB);
  if (!a || !b) return 21;
  const luminance = (c: {r: number; g: number; b: number}) => {
    const channel = (v: number) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b);
  };
  const l1 = luminance(a);
  const l2 = luminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

export function resolveFontStyle(
  weight: BubbleFontWeight | undefined,
  bgColor: string | undefined,
  textColor: string | undefined,
): {
  fontWeight: '400' | '700' | '900';
  fontFamily: string;
  fontStyle: 'normal';
  color: string;
  textShadowColor?: string;
  textShadowRadius?: number;
  textShadowOffset?: {width: number; height: number};
} {
  const fontWeight = weight === 'black' ? '900' : weight === 'bold' ? '700' : '400';
  const fontFamily =
    weight === 'black' || weight === 'bold' ? 'Inter_700Bold' : 'Inter_400Regular';
  const isDark = (hex?: string): boolean => {
    if (!hex || !/^#[0-9a-fA-F]{6}$/.test(hex)) return false;
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return 0.299 * r + 0.587 * g + 0.114 * b < 140;
  };
  const fallbackColor = isDark(bgColor) ? '#F8F8FA' : '#111115';
  let color = textColor || fallbackColor;
  let lowContrast = false;
  if (bgColor && textColor) {
    const ratio = contrastRatio(bgColor, textColor);
    if (ratio < 4.5) {
      // Busy or low-contrast artwork: fall back to the high-contrast ink and
      // add a subtle outline/shadow so the translation stays legible.
      color = isDark(bgColor) ? '#FFFFFF' : '#111115';
      lowContrast = true;
    }
  }
  if (lowContrast || !bgColor || !textColor) {
    return {
      fontWeight,
      fontFamily,
      fontStyle: 'normal',
      color,
      textShadowColor: isDark(bgColor) ? 'rgba(0,0,0,0.85)' : 'rgba(255,255,255,0.9)',
      textShadowRadius: lowContrast ? 2.5 : 1.5,
      textShadowOffset: {width: 0, height: 0},
    };
  }
  return {
    fontWeight,
    fontFamily,
    fontStyle: 'normal',
    color,
  };
}
