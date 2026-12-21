import axios from 'axios';
import {resolveMyMemorySourceLang} from './textLanguage';

export interface TranslatorCustomConfig {
  customEndpoint?: string;
  customApiKey?: string;
  customModel?: string;
}

export const TARGET_LANGUAGE_NAMES: Record<string, string> = {
  en: 'natural English',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  pt: 'Portuguese',
  it: 'Italian',
  id: 'Indonesian',
  nl: 'Dutch',
  tr: 'Turkish',
  vi: 'Vietnamese',
  tl: 'Filipino',
  ru: 'Russian',
  ja: 'Japanese',
  ko: 'Korean',
  'zh-CN': 'Simplified Chinese',
  'zh-TW': 'Traditional Chinese',
  ar: 'Arabic',
  hi: 'Hindi',
  th: 'Thai',
  el: 'Greek',
  he: 'Hebrew',
};

export function getTargetLanguageName(code: string): string {
  return TARGET_LANGUAGE_NAMES[code] || code || 'natural English';
}

export function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error(message));
      }
    }, ms);
    promise.then(
      value => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(value);
        }
      },
      error => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(error);
        }
      },
    );
  });
}

export function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>(resolve => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, {once: true});
  });
}

/**
 * Native fetch with AbortController timeout (matches titleTranslator.ts reliability on RN Android)
 */
export async function fetchJsonWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs: number = 7000,
  outerSignal?: AbortSignal,
  maxAttempts: number = 2,
): Promise<any> {
  if (outerSignal?.aborted) {
    throw new Error('Aborted');
  }
  let lastError: any;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (outerSignal?.aborted) throw new Error('Aborted');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const onOuterAbort = () => ctrl.abort();
    if (outerSignal) {
      outerSignal.addEventListener('abort', onOuterAbort, {once: true});
    }
    let retryable = false;
    try {
      const res = await fetch(url, {
        ...options,
        signal: ctrl.signal,
      });
      if (!res.ok) {
        retryable = res.status === 408 || res.status === 429 || res.status >= 500;
        const httpError: any = new Error(`HTTP ${res.status}`);
        httpError.retryable = retryable;
        throw httpError;
      }
      return await res.json();
    } catch (err: any) {
      lastError = err;
      if (outerSignal?.aborted || attempt >= maxAttempts) throw err;
      const isAbort = err?.name === 'AbortError';
      const isParseError = err instanceof SyntaxError || err?.name === 'SyntaxError';
      const canRetry =
        err?.retryable === true ||
        (err?.retryable === undefined && !isAbort && !isParseError) ||
        isAbort;
      if (!canRetry) throw err;
    } finally {
      clearTimeout(timer);
      if (outerSignal) {
        outerSignal.removeEventListener('abort', onOuterAbort);
      }
    }
    // Exponential-ish backoff capped so page translation stays responsive.
    await delay(180 * attempt, outerSignal);
  }
  throw lastError || new Error('Request failed');
}

export async function translateSingleGtx(
  text: string,
  sl: string,
  tl: string,
  signal?: AbortSignal,
): Promise<{text: string; detectedLang?: string} | null> {
  const clean = (text || '').trim();
  if (!clean) return null;
  try {
    const gtxUrl = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(
      sl || 'auto',
    )}&tl=${encodeURIComponent(tl || 'en')}&dt=t&q=${encodeURIComponent(clean)}`;
    const data = await fetchJsonWithTimeout(gtxUrl, {method: 'GET'}, 4500, signal);
    const detectedLang = typeof data?.[2] === 'string' ? data[2] : undefined;
    if (Array.isArray(data?.[0])) {
      let merged = '';
      for (const chunk of data[0]) {
        if (Array.isArray(chunk) && chunk[0]) {
          merged += chunk[0];
        } else if (typeof chunk === 'string') {
          merged += chunk;
        }
      }
      if (merged.trim()) {
        return {text: merged.trim(), detectedLang};
      }
    }
  } catch {}
  return null;
}

function extractClients5Text(item: any): string | null {
  if (typeof item === 'string' && item.trim()) return item.trim();
  if (Array.isArray(item)) {
    const first = item[0];
    if (typeof first === 'string' && first.trim()) return first.trim();
    if (Array.isArray(first) && typeof first[0] === 'string' && first[0].trim()) {
      return first[0].trim();
    }
  }
  return null;
}

export async function translateSingleClients5(
  text: string,
  sl: string,
  tl: string,
  signal?: AbortSignal,
): Promise<string | null> {
  const clean = (text || '').trim();
  if (!clean) return null;
  try {
    const url = `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=${encodeURIComponent(
      sl || 'auto',
    )}&tl=${encodeURIComponent(tl || 'en')}&q=${encodeURIComponent(clean)}`;
    const data = await fetchJsonWithTimeout(url, {method: 'GET'}, 4000, signal);
    if (Array.isArray(data)) {
      const extracted = extractClients5Text(data[0] ?? data);
      if (extracted) return extracted;
    }
  } catch {}
  return null;
}

/**
 * Batch translate multiple lines through the Chrome clients5 mirror using
 * repeated `q` parameters. It returns one string per input line, so there is
 * no newline-splitting ambiguity, and it is much faster than N separate
 * fallback requests when GTX is throttled.
 */
export async function translateBatchClients5(
  texts: string[],
  sl: string,
  tl: string,
  signal?: AbortSignal,
): Promise<string[] | null> {
  const clean = (texts || []).map(t => (t || '').trim());
  if (clean.length === 0) return [];
  if (clean.some(t => !t)) return null;
  if (clean.length === 1) {
    const single = await translateSingleClients5(clean[0], sl, tl, signal);
    return single ? [single] : null;
  }
  try {
    const query = clean
      .map(t => `&q=${encodeURIComponent(t.replace(/[\r\n]+/g, ' '))}`)
      .join('');
    const url = `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=${encodeURIComponent(
      sl || 'auto',
    )}&tl=${encodeURIComponent(tl || 'en')}${query}`;
    const data = await fetchJsonWithTimeout(url, {method: 'GET'}, 4000, signal);
    if (Array.isArray(data) && data.length === clean.length) {
      const out = data.map(extractClients5Text);
      if (out.every((t): t is string => Boolean(t))) {
        return out as string[];
      }
    }
  } catch {}
  return null;
}

export async function translateSingleMyMemory(
  text: string,
  configuredSource: string,
  targetCode: string,
  signal?: AbortSignal,
): Promise<string | null> {
  const clean = (text || '').trim();
  if (!clean) return null;
  const target =
    targetCode === 'zh' ? 'zh-CN' : targetCode === 'he' ? 'he' : targetCode || 'en';
  const source = resolveMyMemorySourceLang(clean, configuredSource);
  if (!source || source === target) return null;
  try {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
      clean,
    )}&langpair=${encodeURIComponent(`${source}|${target}`)}`;
    const data = await fetchJsonWithTimeout(url, {method: 'GET'}, 4500, signal);
    if (data?.responseStatus && Number(data.responseStatus) !== 200) return null;
    const translated = data?.responseData?.translatedText;
    if (typeof translated !== 'string') return null;
    const cleanTranslated = translated.trim();
    if (
      !cleanTranslated ||
      /MYMEMORY WARNING|QUERY LENGTH LIMIT|INVALID LANGUAGE PAIR|NO QUERY SPECIFIED/i.test(
        cleanTranslated,
      )
    ) {
      return null;
    }
    return cleanTranslated;
  } catch {}
  return null;
}

/**
 * Custom OpenAI/OpenRouter/Ollama endpoint translator
 */
export async function translateViaCustomEndpoint(
  texts: string[],
  config: TranslatorCustomConfig,
  signal?: AbortSignal,
  targetCode: string = 'en',
  contexts?: Array<{before: string[]; after: string[]}>,
): Promise<string[] | null> {
  if (!config.customEndpoint) return null;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (config.customApiKey) {
    headers.Authorization = `Bearer ${config.customApiKey}`;
  }

  const targetName = getTargetLanguageName(targetCode);
  const items = texts.map((text, index) => ({
    index,
    text,
    contextBefore: contexts?.[index]?.before || [],
    contextAfter: contexts?.[index]?.after || [],
  }));
  const payload = {
    model: config.customModel || 'gpt-4o-mini',
    messages: [
      {
        role: 'system',
        content:
          `You are an expert manga/manhwa translator. Translate each item.text into ${targetName} so it reads like a professional official release: natural, concise spoken dialogue that fits inside a speech bubble, while preserving meaning, tone, names, honorifics and punctuation. ` +
          'Use item.contextBefore/item.contextAfter (neighboring speech bubbles) to resolve pronouns, speaker tone, names and continuity. Translate each item independently; never merge items, repeat text, or add commentary/notes. Preserve intentional line breaks inside an item. ' +
          'Leave natural English dialogue unchanged when the target is natural English. ' +
          'Return strictly a JSON array of strings ordered by item.index, matching the exact input length.',
      },
      {
        role: 'user',
        content: JSON.stringify(items),
      },
    ],
    temperature: 0.2,
  };

  let response: any = null;
  let lastError: any = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    if (signal?.aborted) throw new Error('Aborted');
    try {
      response = await axios.post(config.customEndpoint, payload, {
        headers,
        timeout: 8000,
        signal,
      });
      lastError = null;
      break;
    } catch (err: any) {
      lastError = err;
      const status = err?.response?.status;
      const retryable = !status || status === 408 || status === 429 || status >= 500;
      if (!retryable || attempt >= 2 || signal?.aborted) throw err;
      await delay(200 * attempt, signal);
    }
  }
  if (lastError) throw lastError;

  const content = response?.data?.choices?.[0]?.message?.content;
  if (content) {
    const clean = content.replace(/```json|```/gi, '').trim();
    const parsed = JSON.parse(clean);
    if (Array.isArray(parsed) && parsed.length === texts.length) {
      return parsed.map(String);
    }
  }
  return null;
}
