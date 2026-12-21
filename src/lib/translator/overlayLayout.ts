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
  /** Pixel width of the displayed bitmap inside the overlay frame. */
  displayWidth: number;
}

export const MIN_READABLE_FONT_SIZE = 10;
const MAX_VERTICAL_HORIZONTAL_EXPANSION = 2.2;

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
  let wide = 0;
  let narrow = 0;
  for (const ch of text || '') {
    const code = ch.codePointAt(0) || 0;
    if (isWideChar(code)) wide++;
    else if (code > 0x20 && code !== 0xa0) narrow++;
  }
  const total = wide + narrow;
  if (total === 0) return 0.55;
  return (wide * 0.98 + narrow * 0.53) / total;
}

/** Rough greedy word-wrapping line count for a candidate font size. */
export function estimateWrappedLines(
  text: string,
  maxWidth: number,
  fontSize: number,
): number {
  const clean = (text || '').replace(/\r/g, '');
  if (!clean.trim() || maxWidth <= 0 || fontSize <= 0) return 1;
  const factor = averageGlyphWidthFactor(clean);
  const maxUnits = Math.max(0.5, maxWidth / (fontSize * factor));
  let lines = 0;
  for (const paragraph of clean.split('\n')) {
    const trimmed = paragraph.trim();
    if (!trimmed) {
      lines += 1;
      continue;
    }
    let current = 0;
    let paragraphLines = 1;
    // Break into wrap units: CJK characters individually, Latin words with spaces.
    const units = trimmed.match(/[\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff]|[^\s\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff]+|\s+/g) || [];
    for (const unit of units) {
      if (/^\s+$/.test(unit)) {
        current += unit.length * 0.5;
        continue;
      }
      const unitUnits =
        [...unit].reduce((sum, ch) => {
          const code = ch.codePointAt(0) || 0;
          return sum + (isWideChar(code) ? 1 / factor : 1);
        }, 0) || 1;
      if (current > 0 && current + unitUnits > maxUnits) {
        paragraphLines += 1;
        current = 0;
      }
      if (unitUnits > maxUnits) {
        // A long token/CJK run wraps mid-token.
        const extra = Math.ceil(unitUnits / maxUnits) - 1;
        paragraphLines += extra;
        current = unitUnits - extra * maxUnits;
      } else {
        current += unitUnits;
      }
    }
    lines += paragraphLines;
  }
  return Math.max(1, lines);
}

export function fitFontSizeToBox(
  text: string,
  boxWidth: number,
  boxHeight: number,
  preferredSize: number,
): number {
  const width = Math.max(1, boxWidth);
  const height = Math.max(1, boxHeight);
  const maxSize = Math.max(5, Math.min(preferredSize, height));
  let size = maxSize;
  while (size > 5) {
    const lines = estimateWrappedLines(text, width, size);
    const needed = lines * size * 1.14;
    if (needed <= height) return Math.round(size);
    size -= 0.5;
  }
  return 5;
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

export function resolveBubbleMaskLayout(
  box: BoundingBoxRatio,
  renderedWidth: number,
  renderedHeight: number,
  fontRatio: number | undefined,
  options: OverlayLayoutOptions = {},
): OverlayBoxLayout & {
  mask: {left: number; top: number; width: number; height: number};
  preferredFontSize: number;
  fittedFontSize: number;
  needsExpand: boolean;
  maskShape: BubbleMaskShape;
  borderRadius: number;
} {
  const mapped = mapImageBoxToOverlay(box, renderedWidth, renderedHeight, options);
  const rawW = Math.max(1, mapped.width);
  const rawH = Math.max(1, mapped.height);
  // Minimal padding: OCR boxes are already around the glyphs; a handful of
  // pixels hides anti-aliased glyph edges without growing a separate box.
  const padX = Math.max(1, Math.min(6, Math.round(rawH * 0.045)));
  const padY = Math.max(1, Math.min(5, Math.round(rawH * 0.045)));
  const top = mapped.top - padY;
  const baseHeight = rawH + padY * 2;
  const baseWidth = rawW + padX * 2;
  const baseLeft = mapped.left - padX;
  const preferred = fontRatio && fontRatio > 0
    ? fontRatio * mapped.displayedHeight
    : Math.min(rawH * 0.78, rawW * 0.7);
  const preferredFontSize = Math.max(6, Math.min(preferred, baseHeight));
  const text = options.text || '';
  const isVerticalLike = Boolean(options.isVertical) || rawH > rawW * 1.35;

  let width = baseWidth;
  let left = baseLeft;
  let fittedFontSize = text
    ? fitFontSizeToBox(text, Math.max(1, baseWidth - 2), Math.max(1, baseHeight - 1), preferredFontSize)
    : preferredFontSize;

  // Vertical Japanese boxes are narrow columns. Instead of squeezing
  // horizontal translation down to an unreadable size, widen the mask
  // horizontally within the displayed image bounds (capped so it never turns
  // into an oversized floating bubble).
  if (isVerticalLike && text && fittedFontSize < MIN_READABLE_FONT_SIZE) {
    const boundsLeft = Math.max(0, mapped.displayLeft);
    const boundsRight = Math.max(
      boundsLeft + baseWidth,
      Math.min(
        Math.max(renderedWidth, mapped.displayLeft + mapped.displayWidth),
        mapped.displayLeft + mapped.displayWidth,
      ),
    );
    const maxAvailable = Math.max(baseWidth, boundsRight - boundsLeft);
    const maxWidth = Math.min(baseWidth * MAX_VERTICAL_HORIZONTAL_EXPANSION, maxAvailable);
    const center = mapped.left + rawW / 2;
    let candidate = baseWidth;
    while (candidate < maxWidth - 0.5) {
      candidate = Math.min(maxWidth, Math.max(candidate + 1, candidate * 1.12));
      const candidateFont = fitFontSizeToBox(
        text,
        Math.max(1, candidate - 2),
        Math.max(1, baseHeight - 1),
        preferredFontSize,
      );
      fittedFontSize = candidateFont;
      if (candidateFont >= MIN_READABLE_FONT_SIZE) break;
    }
    width = candidate;
    const desiredLeft = center - width / 2;
    left = Math.max(boundsLeft, Math.min(desiredLeft, boundsRight - width));
    // Recompute after clamping if the mask had to shift.
    fittedFontSize = fitFontSizeToBox(
      text,
      Math.max(1, width - 2),
      Math.max(1, baseHeight - 1),
      preferredFontSize,
    );
  }

  const maskShape = detectBubbleMaskShape(box, options.isVertical);
  const borderRadius = resolveMaskBorderRadius(width, baseHeight, maskShape);
  return {
    ...mapped,
    mask: {left, top, width, height: baseHeight},
    preferredFontSize,
    fittedFontSize,
    needsExpand: Boolean(text) && fittedFontSize < MIN_READABLE_FONT_SIZE,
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
  fontStyle: 'normal';
  color: string;
  textShadowColor?: string;
  textShadowRadius?: number;
  textShadowOffset?: {width: number; height: number};
} {
  const fontWeight = weight === 'black' ? '900' : weight === 'bold' ? '700' : '400';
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
      fontStyle: 'normal',
      color,
      textShadowColor: isDark(bgColor) ? 'rgba(0,0,0,0.85)' : 'rgba(255,255,255,0.9)',
      textShadowRadius: lowContrast ? 2.5 : 1.5,
      textShadowOffset: {width: 0, height: 0},
    };
  }
  return {
    fontWeight,
    fontStyle: 'normal',
    color,
  };
}
