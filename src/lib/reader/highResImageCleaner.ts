/**
 * Vega Komix - Maximum Resolution & High-Fidelity Image URL Cleaner
 *
 * Strips all CDN resizing parameters, downscaling suffixes, and thumbnail markers
 * to guarantee 100% full original uncompressed resolution.
 *
 * Strips:
 * - Dimension suffixes: -350x476, -193x278, -1200x800
 * - WordPress auto-scale suffixes: -scaled, -scaled-1200x800
 * - CDN resizing query params: ?resize=..., ?w=..., ?width=..., ?h=..., ?height=..., ?quality=..., ?q=..., ?strip=..., ?fit=..., ?crop=..., ?format=webp&w=...
 */

export function cleanHighResImageUrl(url: string): string {
  if (!url) return '';
  let clean = url.trim();

  // Filter placeholder / tracking / spinner assets (match basename/extension, never path folders like /downloading/)
  const lower = clean.toLowerCase();
  const withoutQuery = lower.split(/[?#]/)[0];
  const fileName = withoutQuery.split('/').pop() || '';
  if (
    lower.includes('dflazy') ||
    withoutQuery.endsWith('.svg') ||
    fileName.includes('1x1') ||
    fileName.includes('spinner') ||
    /^loading[-_.]/.test(fileName)
  ) {
    return '';
  }

  // 1. Strip WordPress & CDN dimension suffixes from filename (e.g. -350x476, -scaled, -scaled-1200x800)
  clean = clean.replace(/-scaled(?:-\d+x\d+)?(\.[a-zA-Z0-9]+)(\?|$)/i, '$1$2');
  clean = clean.replace(/-\d+x\d+(\.[a-zA-Z0-9]+)(\?|$)/i, '$1$2');

  // 2. Strip CDN downscaling & quality reduction query parameters
  try {
    const isProtocolRelative = clean.startsWith('//');
    const testUrl = isProtocolRelative ? `https:${clean}` : clean;
    if (testUrl.startsWith('http://') || testUrl.startsWith('https://')) {
      const parsed = new URL(testUrl);
      const paramsToRemove = [
        'resize',
        'w',
        'width',
        'h',
        'height',
        'quality',
        'q',
        'strip',
        'fit',
        'crop',
        'max-width',
        'max-height',
        'zoom',
      ];
      let removedAny = false;
      for (const p of paramsToRemove) {
        if (parsed.searchParams.has(p)) {
          parsed.searchParams.delete(p);
          removedAny = true;
        }
      }

      // Strip format=webp if accompanied by resizing or from known WordPress/Jetpack CDNs
      if (
        parsed.searchParams.get('format') === 'webp' &&
        (removedAny ||
          parsed.hostname.includes('wp.com') ||
          parsed.hostname.includes('wordpress.com') ||
          parsed.hostname.includes('i0.wp.com') ||
          parsed.hostname.includes('i1.wp.com') ||
          parsed.hostname.includes('i2.wp.com'))
      ) {
        parsed.searchParams.delete('format');
        removedAny = true;
      }

      if (removedAny) {
        const searchStr = parsed.searchParams.toString();
        const base = `${parsed.origin}${parsed.pathname}`;
        clean = isProtocolRelative
          ? `${base.replace(/^https?:/, '')}${searchStr ? `?${searchStr}` : ''}`
          : `${base}${searchStr ? `?${searchStr}` : ''}`;
      }
    }
  } catch {
    // Fallback regex cleanup if URL constructor fails
    clean = clean.replace(
      /([?&])(?:resize|w|width|h|height|quality|q|format|strip)=[^&#]*/gi,
      '$1'
    );
    clean = clean.replace(/[?&]+$/, '').replace(/\?&/, '?');
  }

  return clean.trim();
}
