/**
 * Romaji -> Japanese conversion helpers.
 *
 * Google GTX leaves romaji untouched even with sl=ja, so romaji bubbles/titles
 * are first converted to kana/kanji through Google Input Tools and then
 * translated as normal Japanese. Grammatical particles are mapped explicitly:
 * Input Tools' first candidate sometimes picks homophonic kanji (和 for wa,
 * 難 for nan, 化 for ka), which makes the downstream translation nonsense.
 */

export const ROMAJI_FUNCTION_WORDS: Record<string, string> = {
  wa: 'は',
  e: 'へ',
  wo: 'を',
  o: 'を',
  ga: 'が',
  ni: 'に',
  de: 'で',
  to: 'と',
  mo: 'も',
  no: 'の',
  ka: 'か',
  yo: 'よ',
  ne: 'ね',
  na: 'な',
  sa: 'さ',
  kara: 'から',
  made: 'まで',
  yori: 'より',
  node: 'ので',
  noni: 'のに',
  demo: 'でも',
  dakedo: 'だけど',
  desu: 'です',
  masu: 'ます',
  masen: 'ません',
  mashita: 'ました',
  deshita: 'でした',
  da: 'だ',
  datta: 'だった',
  janai: 'じゃない',
  nai: 'ない',
  tai: 'たい',
  nan: '何',
  nani: '何',
  dare: '誰',
  doko: 'どこ',
  naze: 'なぜ',
  itsu: 'いつ',
  doushite: 'どうして',
  dou: 'どう',
  sou: 'そう',
  deshou: 'でしょう',
  darou: 'だろう',
  kudasai: 'ください',
  nasai: 'なさい',
};

const ROMAJI_WORD_RE = /[A-Za-z]+(?:['\u2019][A-Za-z]+)?/;

export function getRomajiWords(line: string): string[] {
  const matches = (line || '').match(new RegExp(ROMAJI_WORD_RE.source, 'g'));
  return matches ? matches : [];
}

export function buildRomajiInputToolsUrl(words: string[], language: string = 'ja'): string {
  const itc = language === 'ja' ? 'ja-t-i0-und' : `${language}-t-i0-und`;
  const text = words.join(' ');
  return `https://inputtools.google.com/request?text=${encodeURIComponent(
    text,
  )}&itc=${encodeURIComponent(itc)}&num=5&cp=0&cs=1&ie=utf-8&oe=utf-8&app=demopage`;
}

/**
 * Convert the first Input Tools candidate back into the original line while
 * preserving punctuation and overriding grammatical words with kana.
 * Returns null when the candidate does not align with the input words.
 */
export function applyRomajiCandidate(original: string, candidate: string): string | null {
  const cleanOriginal = (original || '').trim();
  const cleanCandidate = (candidate || '').trim();
  if (!cleanOriginal || !cleanCandidate) return null;

  const words = getRomajiWords(cleanOriginal);
  if (words.length === 0) return null;
  const tokens = cleanCandidate.split(/[\s\u3000]+/).filter(Boolean);
  if (tokens.length !== words.length) return null;

  const converted = words.map((word, index) => {
    const functionWord = ROMAJI_FUNCTION_WORDS[word.toLowerCase()];
    return functionWord || tokens[index];
  });

  const parts = cleanOriginal.split(/([A-Za-z]+(?:['\u2019][A-Za-z]+)?)/g);
  let wordIndex = 0;
  let result = '';
  for (const part of parts) {
    if (ROMAJI_WORD_RE.test(part) && /^[A-Za-z]/.test(part)) {
      result += converted[wordIndex] ?? part;
      wordIndex++;
    } else {
      result += part;
    }
  }
  return result.trim() || null;
}
