/**
 * Lightweight, offline text/script language analysis for the Vega Komix
 * manga translator.
 *
 * The translator must decide, with zero network round-trips, whether a line
 * of OCR text needs translating at all:
 *   - non-Latin scripts (Japanese, Korean, Chinese, Cyrillic, Arabic, ...)
 *     always need translation;
 *   - Latin-script dialogue is translated only when it is actually a foreign
 *     language (Spanish, French, Indonesian, ...), accented foreign text, or
 *     romaji (Japanese written with Latin letters);
 *   - natural English dialogue, SFX, numbers and punctuation are left alone.
 *
 * All functions in this file are pure and dependency-free so they can be unit
 * tested in Node and reused by both the bubble engine and title translator.
 */

export type ScriptKind =
  | 'none'
  | 'cjk'
  | 'hangul'
  | 'cyrillic'
  | 'arabic'
  | 'hebrew'
  | 'greek'
  | 'devanagari'
  | 'thai'
  | 'other-foreign'
  | 'latin';

export interface TextLanguageAnalysis {
  /** Dominant script of the text. */
  script: ScriptKind;
  /** Best-guess source language code ('ja', 'ko', 'zh', 'es', 'fr', ...), or null. */
  language: string | null;
  /** True when the text looks like natural English. */
  isEnglish: boolean;
  /** True when Latin-letter text is Japanese romaji. */
  isRomaji: boolean;
  /** True when the text contains foreign accented Latin letters. */
  hasAccents: boolean;
  /** True when this line/bubble should be translated to the target language. */
  needsTranslation: boolean;
  /** True when there is enough evidence for the chosen language. */
  confident: boolean;
}

const KANA_RE = /[\u3040-\u309f\u30a0-\u30ff\u31f0-\u31ff\uff66-\uff9f]/;
const HAN_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
const HANGUL_RE = /[\uac00-\ud7af\u1100-\u11ff\u3130-\u318f]/;
const CYRILLIC_RE = /[\u0400-\u04ff\u0500-\u052f]/;
const ARABIC_RE = /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb50-\ufdff\ufe70-\ufeff]/;
const HEBREW_RE = /[\u0590-\u05ff]/;
const GREEK_RE = /[\u0370-\u03ff\u1f00-\u1fff]/;
const DEVANAGARI_RE = /[\u0900-\u097f]/;
const THAI_RE = /[\u0e00-\u0e7f]/;
const ARMENIAN_GEORGIAN_RE = /[\u0530-\u058f\u10a0-\u10ff]/;
const OTHER_FOREIGN_RE = /[\u0980-\u09ff\u0a80-\u0aff\u0b80-\u0bff\u0c00-\u0c7f\u0c80-\u0cff\u0d00-\u0d7f\u0d80-\u0dff\u0e80-\u0eff\u0f00-\u0fff\u1000-\u109f\u1780-\u17ff]/;

// Latin letters with diacritics (Latin-1 Supplement through Latin Extended
// Additional). Covers ES/FR/DE/PT/IT/PL/TR/VI/RO/etc.
const ACCENTED_LATIN_RE =
  /[\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u024f\u1e00-\u1eff]/;
const LATIN_LETTER_RE = /[A-Za-z\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u024f\u1e00-\u1eff]/;

const setsToRegex = (words: string[]): Set<string> => new Set(words);

const foldLatin = (text: string): string => {
  try {
    return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  } catch {
    // Fallback for runtimes without String.prototype.normalize
    return text
      .replace(/[àáâãäåāăą]/g, 'a')
      .replace(/[çćĉċč]/g, 'c')
      .replace(/[ďđ]/g, 'd')
      .replace(/[èéêëēĕėęě]/g, 'e')
      .replace(/[ĝğġģ]/g, 'g')
      .replace(/[ĥħ]/g, 'h')
      .replace(/[ìíîïĩīĭįı]/g, 'i')
      .replace(/[ĵ]/g, 'j')
      .replace(/[ķ]/g, 'k')
      .replace(/[ĺļľłŀ]/g, 'l')
      .replace(/[ñńņňŉ]/g, 'n')
      .replace(/[òóôõöøōŏő]/g, 'o')
      .replace(/[ŕŗř]/g, 'r')
      .replace(/[śŝşšș]/g, 's')
      .replace(/[ťţț]/g, 't')
      .replace(/[ùúûüũūŭůűų]/g, 'u')
      .replace(/[ŵ]/g, 'w')
      .replace(/[ýÿŷ]/g, 'y')
      .replace(/[źżž]/g, 'z');
  }
};

const EN_WORDS = setsToRegex(
  (
    "i me my mine myself we us our ours ourselves you your yours yourself yourselves he him his himself she her hers herself it its itself they them their theirs themselves " +
    'what which who whom whose this that these those am is are was were be been being have has had having do does did doing will would shall should can could may might must ' +
    "can't cannot cant won't wont don't dont doesn't doesnt didn't didnt isn't isnt aren't arent wasn't wasnt weren't werent haven't havent hasn't hasnt hadn't hadnt wouldn't wouldnt couldn't couldnt shouldn't shouldnt i'm im i've ive i'll ill i'd id you're youre you've youve you'll youll he's hes she's shes it's its we're were we've weve they're theyre that's thats there's theres " +
    'a an the and but if or because as until while of at by for with about against between into through during before after above below to from up down in out on off over under again further then once here there when where why how ' +
    'all any both each few more most other some such no nor not only own same so than too very just now also ' +
    'yeah yes hey oh ah eh huh hmm please thanks thank sorry wait stop help run look come take give make know think want need love like feel see hear say tell let lets okay ok well really maybe right sure good bad nice great man girl boy guys ' +
    'one two three something nothing anything everything someone anyone everyone somebody nobody people time day night world life death kill die dead friend friends school home mother father mom dad brother sister baby kid kids god damn hell shit fuck fucking sex ass bitch bastard idiot stupid crazy beautiful cute strong weak power fight win lose ' +
    'get got go going gonna wanna been being having doing ' +
    'secret family story chapter interesting please stop waiting looking coming trying talking saying asking telling working playing living dying'
  ).split(/\s+/),
);

const ROMAJI_STRONG = setsToRegex(
  (
    'ohayou ohayo arigatou arigato gozaimasu gozaimashita gozaimashou konnichiwa konbanwa oyasumi sayounara sayonara itadakimasu gochisousama gochisousama tadaima okaeri itterasshai kudasai onegaishimasu sumimasen gomen gomennasai gomennasai daisuki sugoi kawaii yamete chotto masaka naruhodo yappari shikashi sorede dakara dakedo desu masu masen mashita deshita janai kore dore kono sono ano dono watashi watashitachi boku bokura ore oretachi omae temee kisama anata kimi kimitachi aitsu koitsu soitsu dore doko koko soko asoko nani nan naze doushite nande itsu dare daijoubu daijobu genki wakaru wakatta wakannai dekiru dekinai aru iru naru suru shinu shinda shineru tasukete tanoshii ureshii kanashii sabishii kowai tsuyoi yowai utsukushii kirei kakkoii subarashii saikou hai iie sokka doumo eeto yoshi yosh makenai katsu makeru tatakau nakama tomodachi yuujin kazoku okaasan otousan okaasan otousan oniichan oneechan imouto otouto sensei senpai kouhai gakkou gakusei seito kyoushi sekai inochi kokoro tamashii yume kibou kizuna heiwa sensou tatakai shouri haiboku otoko onna kodomo hito minna jibun riyuu wake koto mono tokoro hazu tsumori youni tame aida mae ato naka soto ue shita migi hidari ushiro soba chikaku tooku itsumo tokidoki motto mada mou sudeni yagate soshite sorekara keredo kedo daga shikamo naraba nara bakari shika dake made yori kara gurai kurai hodo nado'
  ).split(/\s+/),
);

const ROMAJI_CONTENT = setsToRegex(
  (
    'himitsu monogatari nikki jikan kazoku kaizoku ou kuni machi mura sora umi yama kawa hoshi tsuki taiyou hikari yami kage honoo mizu kaze tsuchi ai koi shoujo shounen isekai nakadashi oppai hentai doujin doujinshi ecchi yuri yaoi harem sukebe oshiri chichi imouto oneechan oniichan okaasan otousan tsundere yandere kimochi shota bakunyuu paizuri ahegao futanari netorare chikan seifuku kitsune akuma tenshi mahou maou yuusha gakuen koukou chuugaku ouij ouji ousama kanojo kareshi haha ane otouto oyako hitozuma jukujo jyukujo musume obasan ojisan obaasan ojiisan shimai kyoudai hajimete oshiego kyoushi gyaru tsuma yome yoru onsen ryokan bukatsu nemuri sainan torokase sunao narenai kakeru motto zutto dame sugiru mitai rashii sou dou kou aa ee un oi kora koi taberu tabeta nomu nonda neru neta okiru okita kau katta uru utta yaru yatta kureru kureta ageru ageta morau moratta miru mita miteru kiku kikoeru hanasu hanashite iu itta omou omotta shiru shitte motsu motte toru totte tsukau tsukatte iku yuku kuru kaeru modoru shinu ikiru ikite aru atta iru ita ikenai ikou koi kudasai nasai nasai masu desu da yo ne zo ze sa ka wa ga wo ni de mo ya na no kara made yori kami kiru katsu tsuku tsuketa tateru tateru kowareru aku akeru shimeru tsukuru naosu sagasu osu hiku kamu nomu yomu kaku tatsu tobu oyogu hashiru aruku asobu matsu mawaru kanjiru shinjiru negau inoru mairu tsureru kesu kieru ochiru tsukamu nigiru oshieru narau oboeru wasureru kotaeru tazuneru iwou iwau'
  ).split(/\s+/),
);

const ROMAJI_PARTICLES = setsToRegex('no wa ga wo ni de mo ka yo ne na to e ya'.split(/\s+/));

const FOREIGN_LANGUAGE_WORDS: Record<string, string[]> = {
  es: (
    'el los las un una unos unas de del al en con por para sin sobre entre hasta desde que como cuando donde quien quienes cual porque pero sino aunque mientras si yo tu mis mi su sus nuestro nuestra ellos ellas nosotros usted ustedes el ella es son era eran fue ser estar estoy estas esta estamos estan tengo tienes tiene tenemos tienen hay muy mas menos mucho mucha muchos muchas poco nada todo toda todos todas tambien tampoco siempre nunca jamas ahora aqui alli eso esto ese esa este esta esos esas estos estas lo le les me te se nos os contigo conmigo gracias hola adios perdon bueno malo grande pequeno amor vida muerte amigo amiga chico chica hombre mujer padre madre hermano hermana donde adonde quien cuanto cuanta cuantos te amo eres soy somos'
  ).split(/\s+/),
  fr: (
    'le la les un une des du de au aux et ou mais donc or ni que qui quoi dont ou quand comment pourquoi parce car si sinon avec sans pour par dans sur sous entre vers chez depuis pendant avant apres ce cet cette ces mon ma mes ton ta tes son sa ses notre nos votre vos leur leurs je tu il elle on nous vous ils elles me te se lui ne pas plus jamais rien personne tout tous toute toutes tres trop peu beaucoup bien mal oui non merci bonjour salut revoir pardon suis es est sommes etes sont etait etaient ete etre avoir ai as a avons avez ont fait faire vais va allons allez vont veux veut pouvons peut peux dois doit sais sait vois voir viens venir dieu amour vie mort ami amie garcon fille homme femme pere mere frere soeur bebe gars mec'
  ).split(/\s+/),
  de: (
    'der die das den dem des ein eine einen einem einer eines und oder aber denn weil wenn als wie was wer wem wen wo wohin woher warum wieso weshalb ich mich mir du dich dir er ihn ihm sie es wir uns ihr euch mein meine meinen meinem meiner dein deine sein seine unser unsere euer eure ist sind war waren bin bist seid habe hast hat haben habt hatte hatten werde wirst wird werden werdet kann kannst konnen konnte muss musst mussen soll sollst sollen will willst wollen darf darfst durfen mag mochte mochtest nicht kein keine keinen nichts nie niemals immer oft schon noch nur auch sehr mehr viel viele wenig alle alles jeder jede jedes hier dort da dann jetzt heute gestern morgen ja nein danke bitte hallo tschuss auf aus bei mit nach von vom zu zum zur fur gegen ohne um uber unter vor hinter zwischen durch leben tod liebe freund freundin junge madchen mann frau vater mutter bruder schwester gott los geht gut schlecht gross klein'
  ).split(/\s+/),
  it: (
    'il lo la i gli le un uno una di del dello della dei degli delle a al allo alla ai agli alle da dal dallo dalla dai dagli dalle in nel nello nella nei negli nelle con su sul sullo sulla sui sugli sulle per tra fra e ed o ma pero perche che chi cosa come quando dove quale quanto non no si io tu lui lei noi voi loro mi ti si ci vi mio mia miei mie tuo tua suo sua nostri vostri questo questa quello quella questi queste sono sei e siamo siete era erano essere ho hai ha abbiamo avete hanno avere posso puoi puo possiamo dovete deve voglio vuoi vuole vogliamo so sai sa vedo vedi vede vieni viene andiamo va vanno molto troppo poco tanto tutto tutti tutte sempre mai niente nulla qualcosa qualcuno anche ancora gia adesso ora qui qua li la amore vita morte amico amica ragazzo ragazza uomo donna padre madre fratello sorella dio ciao grazie scusa perdono'
  ).split(/\s+/),
  pt: (
    'o a os as um uma uns umas de do da dos das em no na nos nas por pelo pela para com sem sobre entre ate desde que quem qual quando onde como porque pois mas porem ou e se nao sim eu tu ele ela nos vos eles elas voce voces me te se lhe meu minha teu tua seu sua nosso nossa este esta esse essa isso isto aquele aquela sao e sou es somos era eram ser estar estou esta estamos estao tenho tem temos tem ha muito muita mais menos pouco tudo todo toda todos todas sempre nunca nada ninguem algo alguem tambem ainda ja agora aqui ali la bem mal obrigado obrigada ola tchau desculpa perdao amor vida morte amigo amiga garoto garota homem mulher pai mae irmao irma deus'
  ).split(/\s+/),
  id: (
    'aku saya kamu kau dia ia kami kita mereka ini itu yang dan atau tetapi tapi namun karena sebab jadi maka jika kalau bila ketika saat di ke dari pada dalam untuk bagi dengan tanpa tentang atas bawah depan belakang samping antara hingga sampai sudah telah belum sedang akan bisa dapat boleh harus mesti perlu tidak tak bukan jangan ya iya apa siapa mana kapan bagaimana kenapa mengapa berapa ada adalah ialah sangat terlalu lebih paling banyak sedikit semua setiap beberapa hanya saja juga lagi masih pernah selalu sering jarang sekarang tadi nanti besok kemarin sini situ sana baik buruk bagus jelek besar kecil cantik tampan kuat lemah cepat lambat cinta sayang suka benci takut marah sedih senang bahagia hidup mati teman sahabat laki perempuan pria wanita ayah ibu kakak adik anak tuhan halo terima kasih maaf permisi selamat'
  ).split(/\s+/),
  nl: (
    'de het een en of maar want omdat als dan toen wanneer waar wie wat hoe waarom ik jij je hij zij ze wij we jullie u mijn jouw zijn haar ons onze hun ben bent is zijn was waren word wordt worden heb hebt heeft hebben had hadden kan kunt kunnen moet moeten mag mogen wil willen zal zullen niet geen niets nooit altijd vaak soms al nog alleen ook zeer meer veel weinig alles iedereen hier daar nu dan straks ja nee dank bedankt sorry hallo doei liefde leven dood vriend vriendin jongen meisje man vrouw vader moeder broer zus god'
  ).split(/\s+/),
  tr: (
    've veya ama fakat cunku eger ki de da ne kim nerede nereye nereden nasil neden nicin ben sen o biz siz onlar benim senin onun bizim sizin onlarin bu su bunu sunu bir iki uc var yok degil evet hayir cok az daha en hep hic simdi burada orada sonra once iyi kotu buyuk kucuk guzel sevgi ask hayat olum arkadas dost erkek kiz adam kadin baba anne kardes tanri merhaba tesekkur lutfen pardon'
  ).split(/\s+/),
  vi: (
    'khong duoc la cua va co mot nhung cac toi ban anh em no ho chung nay do kia gi nao sao the nhu rat qua lam da dang se phai can muon biet thay nghe noi di den ve o trong ngoai tren duoi truoc sau voi cung cho nguoi cai con chua chang dung hay vay nhi giup cam on xin loi chao tam biet yeu thuong ghet song chet dan ong ba cha me chi em troi chua'
  ).split(/\s+/),
  tl: (
    'ang ng mga sa na at o pero kung kasi dahil para kay ko mo niya namin natin ninyo nila ako ikaw ka siya kami tayo kayo sila ito iyon iyan dito diyan doon sino ano saan kailan bakit paano magkano may wala hindi oo opo salamat po pasensya paumanhin mahal buhay kamatayan kaibigan lalaki babae anak ama ina kapatid diyos'
  ).split(/\s+/),
};

const FOREIGN_LANGUAGE_SETS: Record<string, Set<string>> = Object.fromEntries(
  Object.entries(FOREIGN_LANGUAGE_WORDS).map(([lang, words]) => [lang, setsToRegex(words)]),
);

const LATIN_TOKEN_RE = /[A-Za-z\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u024f\u1e00-\u1eff]+(?:['\u2019][A-Za-z]+)?/g;

function latinTokens(text: string): string[] {
  const matches = text.match(LATIN_TOKEN_RE) || [];
  return matches.map(t => t.toLowerCase().replace(/\u2019/g, "'"));
}

// Hepburn-ish mora parser used as a weak supporting signal for romaji
// vocabulary the static lists do not know (e.g. uncommon verbs/names).
const MORA_CHUNKS = [
  'kya', 'kyu', 'kyo', 'sha', 'shu', 'sho', 'shi', 'she', 'chi', 'cha', 'chu', 'cho', 'che', 'tsu',
  'ja', 'ju', 'jo', 'je', 'bya', 'byu', 'byo', 'pya', 'pyu', 'pyo', 'rya', 'ryu', 'ryo',
  'gya', 'gyu', 'gyo', 'nya', 'nyu', 'nyo', 'hya', 'hyu', 'hyo', 'mya', 'myu', 'myo',
  'fa', 'fi', 'fu', 'fe', 'fo', 'va', 'vi', 'vu', 've', 'vo', 'wi', 'we', 'wo',
  'ka', 'ki', 'ku', 'ke', 'ko', 'sa', 'si', 'su', 'se', 'so', 'ta', 'ti', 'tu', 'te', 'to',
  'na', 'ni', 'nu', 'ne', 'no', 'ha', 'hi', 'hu', 'he', 'ho', 'ma', 'mi', 'mu', 'me', 'mo',
  'ya', 'yu', 'yo', 'ra', 'ri', 'ru', 're', 'ro', 'wa', 'ga', 'gi', 'gu', 'ge', 'go',
  'za', 'zi', 'zu', 'ze', 'zo', 'da', 'di', 'du', 'de', 'do', 'ba', 'bi', 'bu', 'be', 'bo',
  'pa', 'pi', 'pu', 'pe', 'po', 'a', 'i', 'u', 'e', 'o', 'n',
];

function isHepburnSyllabifiable(token: string): boolean {
  if (!/^[a-z]+$/.test(token) || token.length < 4) return false;
  let i = 0;
  let mora = 0;
  while (i < token.length) {
    // Sokuon: doubled consonant (e.g. matte, kitto)
    if (
      i + 1 < token.length &&
      token[i] === token[i + 1] &&
      !'aeioun'.includes(token[i])
    ) {
      i += 1;
      continue;
    }
    let matched = '';
    for (const chunk of MORA_CHUNKS) {
      if (token.startsWith(chunk, i)) {
        matched = chunk;
        break;
      }
    }
    if (!matched) return false;
    if (matched === 'n' && i + 1 < token.length && 'aeiouny'.includes(token[i + 1])) {
      // 'n' before vowel/y must be n' in Hepburn, but allow common spellings
      // like "kanojo" only if the rest still parses (handled by continuing).
    }
    i += matched.length;
    mora += 1;
  }
  return mora >= 2;
}

function computeScores(tokens: string[]): {
  english: number;
  foreign: Array<{lang: string; score: number}>;
} {
  let english = 0;
  for (const token of tokens) {
    if (EN_WORDS.has(token)) english += 1;
  }
  const foreign: Array<{lang: string; score: number}> = [];
  for (const [lang, set] of Object.entries(FOREIGN_LANGUAGE_SETS)) {
    let score = 0;
    for (const token of tokens) {
      if (set.has(token)) score += 1;
    }
    if (score > 0) foreign.push({lang, score});
  }
  foreign.sort((a, b) => b.score - a.score);
  return {english, foreign};
}

/**
 * Detect whether Latin-letter text is Japanese romaji.
 * Requires Japanese particles/copula/vocabulary evidence, not just open
 * syllables, and yields to stronger English/other-language evidence.
 */
export function isLikelyRomaji(rawText: string): boolean {
  const text = (rawText || '').trim();
  if (!text) return false;
  if (!LATIN_LETTER_RE.test(text)) return false;
  if (ACCENTED_LATIN_RE.test(text)) return false;
  if (KANA_RE.test(text) || HAN_RE.test(text) || HANGUL_RE.test(text)) return false;
  // Contractions are an English tell.
  const tokens = latinTokens(text);
  if (tokens.length === 0) return false;
  if (tokens.some(t => /^(?:i'm|i've|i'll|i'd|don't|doesn't|didn't|can't|won't|isn't|aren't|wasn't|weren't|haven't|hasn't|hadn't|wouldn't|couldn't|shouldn't|you're|you've|you'll|he's|she's|it's|we're|they're|that's|there's)$/.test(t))) {
    return false;
  }

  const folded = tokens.map(t => foldLatin(t));
  const {english, foreign} = computeScores(folded);

  let strong = 0;
  let content = 0;
  let particles = 0;
  let markers = 0;
  let syllableTokens = 0;
  let hepburnNonParticle = 0;
  let particleCount = 0;

  folded.forEach((token, index) => {
    const isParticle = ROMAJI_PARTICLES.has(token) && !ROMAJI_STRONG.has(token);
    if (ROMAJI_STRONG.has(token)) {
      strong += 1;
    } else if (isParticle) {
      // Particle tokens ('no', 'ga', 'wa', ...) are never content words;
      // counting them as both made plain English ("No problem") look romaji.
      if (index > 0 && token.length <= 2) particles += 1;
    } else if (ROMAJI_CONTENT.has(token)) {
      content += 1;
    }
    if (isParticle && index > 0) particleCount += 1;
    if (!isParticle && token.length >= 4 && isHepburnSyllabifiable(token) && !EN_WORDS.has(token)) {
      hepburnNonParticle += 1;
    }
    if (token.length >= 3 && /(?:ou|uu|aa|ii|ee|oo|masu|masen|mashita|desu|deshita|nai|tai|teru|teta|chau|janai|sugiru|rashii|ppoi)$/.test(token)) {
      markers += 1;
    }
    if (isHepburnSyllabifiable(token) && !EN_WORDS.has(token)) {
      syllableTokens += 1;
    }
  });

  // Also count particles that are also strong/common words like 'no', 'ka', 'yo'
  // when they appear in non-initial position and are not part of English text.
  const particleLike = folded.filter(
    (t, i) => i > 0 && ROMAJI_PARTICLES.has(t) && !ROMAJI_STRONG.has(t),
  ).length;
  const particleScore = Math.max(particles, particleLike);

  const romajiScore =
    strong * 2.0 +
    content * 1.0 +
    particleScore * 1.1 +
    markers * 0.4 +
    (syllableTokens >= 2 ? Math.min(1.0, syllableTokens * 0.25) : 0);

  const topForeignScore = foreign.length > 0 ? foreign[0].score : 0;

  const nonParticleCount = folded.length - (strong + content + particleScore);
  const hepburnRatio =
    nonParticleCount > 0
      ? Math.min(1, hepburnNonParticle / nonParticleCount)
      : 0;
  const grammaticalPattern =
    particleCount >= 1 && hepburnNonParticle >= 1 && hepburnRatio >= 0.75;

  if (strong === 0 && content === 0 && !grammaticalPattern) return false;
  // Known other-language stopwords beat romaji unless romaji evidence is very strong.
  if (topForeignScore >= 2 && topForeignScore >= romajiScore * 0.6) return false;
  if (english >= 2 && romajiScore < english * 1.15) return false;
  if (english >= 1 && strong === 0 && !grammaticalPattern && romajiScore < 2.6) return false;

  // Single-token text: only translate unambiguous romaji words. English
  // collisions like "ore" (metal) or "hai" are left untouched on their own.
  if (folded.length === 1) {
    if (folded[0] === 'ore' || folded[0] === 'hai') return false;
    return strong >= 1 && (folded[0].length >= 4 || ROMAJI_STRONG.has(folded[0]));
  }

  if (grammaticalPattern && english === 0 && romajiScore >= 1.6) {
    return true;
  }

  return romajiScore >= 2.0 && (strong >= 1 || content + particleScore >= 2);
}

function detectScript(text: string): {
  script: ScriptKind;
  language: string | null;
} {
  if (HANGUL_RE.test(text)) return {script: 'hangul', language: 'ko'};
  if (KANA_RE.test(text)) return {script: 'cjk', language: 'ja'};
  if (HAN_RE.test(text)) return {script: 'cjk', language: null};
  if (CYRILLIC_RE.test(text)) return {script: 'cyrillic', language: 'ru'};
  if (ARABIC_RE.test(text)) return {script: 'arabic', language: 'ar'};
  if (HEBREW_RE.test(text)) return {script: 'hebrew', language: 'he'};
  if (GREEK_RE.test(text)) return {script: 'greek', language: 'el'};
  if (DEVANAGARI_RE.test(text)) return {script: 'devanagari', language: 'hi'};
  if (THAI_RE.test(text)) return {script: 'thai', language: 'th'};
  if (ARMENIAN_GEORGIAN_RE.test(text) || OTHER_FOREIGN_RE.test(text)) {
    return {script: 'other-foreign', language: null};
  }
  return {script: LATIN_LETTER_RE.test(text) ? 'latin' : 'none', language: null};
}

export function containsForeignScript(text: string): boolean {
  return (
    KANA_RE.test(text) ||
    HAN_RE.test(text) ||
    HANGUL_RE.test(text) ||
    CYRILLIC_RE.test(text) ||
    ARABIC_RE.test(text) ||
    HEBREW_RE.test(text) ||
    GREEK_RE.test(text) ||
    DEVANAGARI_RE.test(text) ||
    THAI_RE.test(text) ||
    ARMENIAN_GEORGIAN_RE.test(text) ||
    OTHER_FOREIGN_RE.test(text)
  );
}

const EMPTY_ANALYSIS: TextLanguageAnalysis = {
  script: 'none',
  language: null,
  isEnglish: false,
  isRomaji: false,
  hasAccents: false,
  needsTranslation: false,
  confident: false,
};

/**
 * Full offline analysis of a line/bubble/title.
 * `sourceLang` is the user-selected default source language (settings value:
 * 'auto', 'ja', 'ko', 'zh', 'es', 'fr', 'de', 'ru', ...). It is only a hint:
 * natural English lines still stay untouched.
 */
export function analyzeText(
  rawText: string,
  sourceLang?: string,
): TextLanguageAnalysis {
  const text = (rawText || '').trim();
  if (!text) return {...EMPTY_ANALYSIS};

  const scriptInfo = detectScript(text);
  const hasKana = KANA_RE.test(text);

  if (scriptInfo.script !== 'latin' && scriptInfo.script !== 'none') {
    return {
      script: scriptInfo.script,
      // Han-only text is ambiguous (Japanese kanji vs Chinese); leave the
      // language unset so the translation API auto-detects it instead of
      // forcing a wrong Chinese source on Japanese manga.
      language: scriptInfo.language || (hasKana ? 'ja' : null),
      isEnglish: false,
      isRomaji: false,
      hasAccents: false,
      needsTranslation: true,
      confident: true,
    };
  }

  // No Latin/foreign letters at all: numbers, punctuation, emoji, SFX symbols.
  if (!LATIN_LETTER_RE.test(text)) {
    return {...EMPTY_ANALYSIS};
  }

  const latinLetters = (text.match(new RegExp(LATIN_LETTER_RE.source, 'g')) || []).join('');
  if (latinLetters.length <= 1) {
    return {...EMPTY_ANALYSIS};
  }

  const hasAccents = ACCENTED_LATIN_RE.test(text);
  const tokens = latinTokens(text);
  if (tokens.length === 0) return {...EMPTY_ANALYSIS};
  const foldedTokens = tokens.map(t => foldLatin(t));
  const {english, foreign} = computeScores(foldedTokens);
  const topForeign = foreign.length > 0 ? foreign[0] : null;
  const normalizedSource = (sourceLang || 'auto').toLowerCase();
  const explicitForeignSource =
    normalizedSource !== 'auto' &&
    normalizedSource !== 'en' &&
    normalizedSource !== 'eng';

  // 1) Clear non-English Latin language from distinctive stopwords/words.
  if (
    topForeign &&
    topForeign.score >= 1 &&
    (topForeign.score > english ||
      (topForeign.score === english && topForeign.score >= 2) ||
      (tokens.length <= 2 && topForeign.score >= 1 && english === 0) ||
      (hasAccents && topForeign.score >= english))
  ) {
    const romaji = isLikelyRomaji(text) && topForeign.lang !== 'id';
    return {
      script: 'latin',
      language: romaji ? 'ja' : topForeign.lang,
      isEnglish: false,
      isRomaji: romaji,
      hasAccents,
      needsTranslation: true,
      confident: true,
    };
  }

  // 2) Romaji (must beat English evidence).
  if (isLikelyRomaji(text)) {
    return {
      script: 'latin',
      language: 'ja',
      isEnglish: false,
      isRomaji: true,
      hasAccents: false,
      needsTranslation: true,
      confident: true,
    };
  }

  // 3) Accented foreign text that our stopword lists don't know (Polish,
  // Czech, Romanian, Hungarian, ...). Keep English sentences with a lone
  // accented loanword (e.g. "I went to the café").
  if (hasAccents) {
    const strongEnglish = english >= 2 && english > (topForeign?.score || 0);
    if (!strongEnglish) {
      return {
        script: 'latin',
        language:
          topForeign && topForeign.score >= 1 ? topForeign.lang : explicitForeignSource ? normalizedSource : null,
        isEnglish: false,
        isRomaji: false,
        hasAccents: true,
        needsTranslation: true,
        confident: Boolean(topForeign && topForeign.score >= 1),
      };
    }
  }

  // 4) English evidence.
  if (english >= 1) {
    return {
      script: 'latin',
      language: 'en',
      isEnglish: true,
      isRomaji: false,
      hasAccents,
      needsTranslation: false,
      confident: true,
    };
  }

  // 5) No English stopwords and no foreign/romaji evidence. Stay
  // conservative so English dialogue, SFX and names are never mangled just
  // because the user picked a source language in Settings. The source
  // choice is passed to the translation API for unambiguous lines.
  if (explicitForeignSource) {
    // Source setting is only an API hint; ambiguous Latin text is still left
    // to the translator's conservative skip path.
  }
  return {
    script: 'latin',
    language: null,
    isEnglish: false,
    isRomaji: false,
    hasAccents,
    needsTranslation: false,
    confident: false,
  };
}

/**
 * True when a line/bubble needs translation. Kept as a named helper for
 * existing call sites and tests.
 */
export function shouldTranslateText(text: string, sourceLang?: string): boolean {
  return analyzeText(text, sourceLang).needsTranslation;
}

/** True for titles that need translation (CJK, foreign Latin, or romaji). */
export function needsTitleTranslationText(rawTitle: string): boolean {
  const title = (rawTitle || '').trim();
  if (!title) return false;
  const analysis = analyzeText(title, 'auto');
  if (analysis.needsTranslation) return true;
  // Titles can be short (one romaji/foreign word); analyzeText intentionally
  // ignores ambiguous single words, so check the stronger single-word cases.
  if (isLikelyRomaji(title)) return true;
  if (ACCENTED_LATIN_RE.test(title)) {
    const tokens = latinTokens(title).map(foldLatin);
    const {english} = computeScores(tokens);
    return english === 0;
  }
  return false;
}

/** Google Translate language code for our internal/settings codes. */
export function toGoogleLangCode(lang?: string): string {
  const code = (lang || 'auto').toLowerCase().trim();
  const map: Record<string, string> = {
    auto: 'auto',
    ja: 'ja',
    jpn: 'ja',
    japanese: 'ja',
    ko: 'ko',
    kor: 'ko',
    korean: 'ko',
    zh: 'zh-CN',
    chs: 'zh-CN',
    cht: 'zh-TW',
    'zh-cn': 'zh-CN',
    'zh-tw': 'zh-TW',
    zhcn: 'zh-CN',
    zhtw: 'zh-TW',
    chinese: 'zh-CN',
    en: 'en',
    eng: 'en',
    english: 'en',
    es: 'es',
    spa: 'es',
    spanish: 'es',
    fr: 'fr',
    fre: 'fr',
    french: 'fr',
    de: 'de',
    ger: 'de',
    german: 'de',
    it: 'it',
    ita: 'it',
    italian: 'it',
    pt: 'pt',
    por: 'pt',
    portuguese: 'pt',
    ru: 'ru',
    rus: 'ru',
    russian: 'ru',
    id: 'id',
    nl: 'nl',
    tr: 'tr',
    vi: 'vi',
    tl: 'tl',
    ar: 'ar',
    he: 'he',
    el: 'el',
    hi: 'hi',
    th: 'th',
  };
  return map[code] || code || 'auto';
}

/** OCR.space language code for our internal codes. */
export function toOcrSpaceLangCode(lang?: string): string {
  const code = (lang || 'auto').toLowerCase().trim();
  const map: Record<string, string> = {
    ja: 'jpn',
    jpn: 'jpn',
    japanese: 'jpn',
    ko: 'kor',
    kor: 'kor',
    korean: 'kor',
    zh: 'chs',
    chs: 'chs',
    cht: 'cht',
    'zh-cn': 'chs',
    'zh-tw': 'cht',
    chinese: 'chs',
    en: 'eng',
    eng: 'eng',
    english: 'eng',
    es: 'spa',
    spa: 'spa',
    fr: 'fre',
    fre: 'fre',
    de: 'ger',
    ger: 'ger',
    it: 'ita',
    ita: 'ita',
    pt: 'por',
    por: 'por',
    ru: 'rus',
    rus: 'rus',
    ar: 'ara',
    nl: 'dut',
    tr: 'tur',
    pl: 'pol',
    sv: 'swe',
    el: 'gre',
  };
  return map[code] || 'eng';
}

/**
 * MyMemory needs a concrete source language (it has no auto mode). Returns
 * null when we cannot determine one rather than guessing a wrong language.
 */
export function resolveMyMemorySourceLang(
  text: string,
  sourceLang?: string,
): string | null {
  const normalized = (sourceLang || 'auto').toLowerCase();
  const code = toGoogleLangCode(normalized);
  if (code && code !== 'auto' && code !== 'en') return code;
  const analysis = analyzeText(text, 'auto');
  if (analysis.isRomaji) return 'ja';
  if (analysis.isEnglish) return 'en';
  if (analysis.language) {
    if (analysis.language === 'zh') return 'zh-CN';
    if (analysis.language === 'he') return 'he';
    if (analysis.language !== 'en') return analysis.language;
  }
  if (KANA_RE.test(text) || HAN_RE.test(text)) {
    return KANA_RE.test(text) ? 'ja' : 'zh-CN';
  }
  if (HANGUL_RE.test(text)) return 'ko';
  if (CYRILLIC_RE.test(text)) return 'ru';
  if (ARABIC_RE.test(text)) return 'ar';
  if (GREEK_RE.test(text)) return 'el';
  return null;
}

/** Detect good OCR.space language candidates in priority order. */
export function ocrSpaceLanguageAttempts(
  languageHint: string,
  attempt: number,
): string {
  const hint = (languageHint || 'auto').toLowerCase();
  if (hint === 'auto') {
    // Auto follows the most common raw manga/manhwa/manhua scripts first and
    // keeps the broad Latin model as the final candidate.
    const autoOrder = ['jpn', 'kor', 'chs', 'eng'];
    return autoOrder[Math.min(Math.max(attempt, 0), autoOrder.length - 1)];
  }
  // For explicit non-auto hints keep the hinted language on the first try;
  // retry with the broad Latin model only if the first attempt fails.
  const primary = toOcrSpaceLangCode(hint);
  if (attempt === 0) return primary;
  return primary === 'eng' ? 'jpn' : 'eng';
}
