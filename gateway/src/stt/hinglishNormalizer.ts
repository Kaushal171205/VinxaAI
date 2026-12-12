/**
 * Optional, independently testable post-processing layer for normalizing
 * Devanagari Hindi segments in mixed Hindi+English (Hinglish) transcripts
 * into Roman-script Hinglish while leaving Latin/English tokens untouched.
 *
 * Disabled by default (HINGLISH_ROMANIZE=false) so Deepgram's native script
 * is preserved unless explicitly enabled.
 */

const DEVANAGARI_REGEX = /[\u0900-\u097F]/;

const COMMON_WORD_MAP: Record<string, string> = {
  कल: 'kal',
  आज: 'aaj',
  हम: 'hum',
  मैं: 'main',
  मेरा: 'mera',
  मेरे: 'mere',
  तुम: 'tum',
  आप: 'aap',
  वह: 'woh',
  यह: 'yeh',
  ये: 'ye',
  वो: 'wo',
  में: 'mein',
  पर: 'par',
  से: 'se',
  को: 'ko',
  का: 'ka',
  की: 'ki',
  के: 'ke',
  है: 'hai',
  हैं: 'hain',
  हूँ: 'hoon',
  था: 'tha',
  थी: 'thi',
  थे: 'the',
  होगा: 'hoga',
  होगी: 'hogi',
  नहीं: 'nahi',
  हाँ: 'haan',
  क्या: 'kya',
  कैसे: 'kaise',
  कब: 'kab',
  कहाँ: 'kahan',
  और: 'aur',
  या: 'ya',
  तो: 'toh',
  भी: 'bhi',
  करेंगे: 'karenge',
  करना: 'karna',
  करते: 'karte',
  रहे: 'rahe',
  रहा: 'raha',
  रही: 'rahi',
  ठीक: 'theek',
  अच्छा: 'accha',
  बहुत: 'bahut',
  ने: 'ne',
  इस: 'is',
  उस: 'us',
  सब: 'sab',
  कुछ: 'kuch',
  बात: 'baat',
  काम: 'kaam',
  लोग: 'log',
  अभी: 'abhi',
  लेकिन: 'lekin',
  क्योंकि: 'kyunki',
  अगर: 'agar',
  जब: 'jab',
  तब: 'tab',
  यहाँ: 'yahan',
  वहाँ: 'wahan',
  हुआ: 'hua',
  हुई: 'hui',
  हुए: 'hue',
  गया: 'gaya',
  गई: 'gayi',
  सकते: 'sakte',
  सकता: 'sakta',
  सकती: 'sakti',
  चाहिए: 'chahiye',
  मतलब: 'matlab',
  समझ: 'samajh',
  बताओ: 'batao',
  करो: 'karo',
  // Corporate & workplace time/connectors
  तक: 'tak',
  बाद: 'baad',
  पहले: 'pehle',
  साथ: 'saath',
  लिए: 'liye',
  बारे: 'baare',
  अगले: 'agle',
  अगला: 'agla',
  पिछले: 'pichle',
  हफ्ते: 'hafte',
  महीने: 'mahine',
  साल: 'saal',
  सुबह: 'subah',
  शाम: 'shaam',
  दोपहर: 'dopahar',
  बजे: 'baje',
  बिल्कुल: 'bilkul',
  जरूर: 'zaroor',
  जरूरी: 'zaroori',
  शायद: 'shayad',
  लगता: 'lagta',
  चाहते: 'chahte',
  चाहता: 'chahta',
  चाहती: 'chahti',
  पड़ेगा: 'padega',
  भेज: 'bhej',
  भेजना: 'bhejna',
  भेजेंगे: 'bhejenge',
  देखते: 'dekhte',
  देखेंगे: 'dekhenge',
  तय: 'tay',
  तैयार: 'taiyaar',
  चर्चा: 'charcha',
  कृपया: 'kripya',
  धन्यवाद: 'dhanyawad',
  // Corporate English loanwords often emitted in Devanagari by STT
  मीटिंग: 'meeting',
  प्रोजेक्ट: 'project',
  क्लाइंट: 'client',
  टीम: 'team',
  बजट: 'budget',
  डेडलाइन: 'deadline',
  स्प्रिंट: 'sprint',
  रिव्यू: 'review',
  अपडेट: 'update',
  रिपोर्ट: 'report',
  प्रेजेंटेशन: 'presentation',
  डॉक्यूमेंट: 'document',
  ईमेल: 'email',
  मेल: 'mail',
  कॉल: 'call',
  शेड्यूल: 'schedule',
  एजेंडा: 'agenda',
  एक्शन: 'action',
  आइटम: 'item',
  डिसीजन: 'decision',
  अप्रूवल: 'approval',
  फीडबैक: 'feedback',
  डिप्लॉय: 'deploy',
  रिलीज: 'release',
  टेस्टिंग: 'testing',
  बग: 'bug',
  इश्यू: 'issue',
  टिकट: 'ticket',
  टास्क: 'task',
  स्टेकहोल्डर: 'stakeholder',
  मैनेजर: 'manager',
  लीड: 'lead',
  कंपनी: 'company',
  ऑफिस: 'office',
  प्रोडक्ट: 'product',
  फीचर: 'feature',
  प्राइसिंग: 'pricing',
  कॉन्ट्रैक्ट: 'contract',
  प्रपोजल: 'proposal',
  डेटा: 'data',
  सर्विस: 'service',
  सर्वर: 'server',
  सिस्टम: 'system',
  प्लान: 'plan',
  टारगेट: 'target',
  गोल्स: 'goals',
  परफॉर्मेंस: 'performance',
  डिस्कस: 'discuss',
  डिस्कशन: 'discussion',
  फाइनलाइज़: 'finalize',
  शेयर: 'share',
  नोट्स: 'notes',
  मिनट्स: 'minutes'
};

const VOWELS: Record<string, string> = {
  अ: 'a',
  आ: 'aa',
  इ: 'i',
  ई: 'ee',
  उ: 'u',
  ऊ: 'oo',
  ऋ: 'ri',
  ए: 'e',
  ऐ: 'ai',
  ओ: 'o',
  औ: 'au'
};

const MATRAS: Record<string, string> = {
  '\u093E': 'a', // ा
  '\u093F': 'i', // ि
  '\u0940': 'ee', // ी
  '\u0941': 'u', // ु
  '\u0942': 'oo', // ू
  '\u0943': 'ri', // ृ
  '\u0947': 'e', // े
  '\u0948': 'ai', // ै
  '\u094B': 'o', // ो
  '\u094C': 'au', // ौ
  '\u094D': '' // virama / halant
};

const CONSONANTS: Record<string, string> = {
  क: 'k',
  ख: 'kh',
  ग: 'g',
  घ: 'gh',
  ङ: 'ng',
  च: 'ch',
  छ: 'chh',
  ज: 'j',
  झ: 'jh',
  ञ: 'ny',
  ट: 't',
  ठ: 'th',
  ड: 'd',
  ढ: 'dh',
  ण: 'n',
  त: 't',
  थ: 'th',
  द: 'd',
  ध: 'dh',
  न: 'n',
  प: 'p',
  फ: 'ph',
  ब: 'b',
  भ: 'bh',
  म: 'm',
  य: 'y',
  र: 'r',
  ल: 'l',
  व: 'v',
  श: 'sh',
  ष: 'sh',
  स: 's',
  ह: 'h',
  क़: 'q',
  ख़: 'kh',
  ग़: 'gh',
  ज़: 'z',
  ड़: 'r',
  ढ़: 'rh',
  फ़: 'f'
};

const NASAL_SIGNS = new Set(['\u0902', '\u0901']); // anusvara ं, chandrabindu ँ

function transliterateDevanagariWord(word: string): string {
  if (COMMON_WORD_MAP[word]) return COMMON_WORD_MAP[word];

  const chars = Array.from(word);
  let out = '';

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const next = chars[i + 1];

    if (VOWELS[ch]) {
      out += VOWELS[ch];
      continue;
    }

    if (CONSONANTS[ch]) {
      out += CONSONANTS[ch];
      if (next && next in MATRAS) {
        out += MATRAS[next];
        i++;
      } else if (i < chars.length - 1 && !NASAL_SIGNS.has(next ?? '')) {
        // Inherent schwa 'a' for non-final consonants without explicit matra
        out += 'a';
      }
      continue;
    }

    if (NASAL_SIGNS.has(ch)) {
      out += 'n';
      continue;
    }

    if (ch === '\u0903') {
      out += 'h';
      continue;
    }

    if (ch === '\u0964') {
      out += '.';
      continue;
    }

    out += ch;
  }

  return out;
}

/**
 * Regex matching non-Latin, non-Devanagari scripts (e.g. Urdu/Arabic, Tamil,
 * Kannada, Telugu, Malayalam, Bengali, Gujarati, Gurmukhi, Oriya, Sinhala, CJK, Cyrillic).
 */
const NON_HINGLISH_SCRIPTS_REGEX =
  /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\u0980-\u09FF\u0A00-\u0A7F\u0A80-\u0AFF\u0B00-\u0B7F\u0B80-\u0BFF\u0C00-\u0C7F\u0C80-\u0CFF\u0D00-\u0D7F\u0D80-\u0DFF\u0E00-\u0E7F\u0400-\u04FF\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF\uFB50-\uFDFF\uFE70-\uFEFF]+/g;

/**
 * Strips non-Hinglish scripts (such as Urdu, Tamil, Kannada, Telugu, etc.)
 * and normalizes whitespace/punctuation spacing.
 */
export function stripNonHinglishScripts(text: string): string {
  const cleaned = text
    .replace(NON_HINGLISH_SCRIPTS_REGEX, ' ')
    .replace(/\s+([.,!?;:])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned;
}

/**
 * Converts Devanagari tokens in a mixed Hindi+English string to Roman Hinglish,
 * preserving all existing Latin/English words and punctuation.
 */
export function romanizeDevanagariToHinglish(text: string): string {
  if (!DEVANAGARI_REGEX.test(text)) return text;

  return text.replace(/[\u0900-\u097F]+/g, (token) => transliterateDevanagariWord(token));
}

export function normalizeHinglishTranscript(
  text: string,
  options: { enabled?: boolean } = {}
): string {
  if (!options.enabled) return text;
  const romanized = romanizeDevanagariToHinglish(text);
  return stripNonHinglishScripts(romanized);
}
