// Instant product search: English, Telugu script, transliterated Telugu and common misspellings.

// Each group lists words customers use for the same thing. A query matching any word in a group
// also matches products whose text contains any other word of the group.
const SYNONYMS = [
  ['tomato', 'tomatoes', 'tamata', 'tamatar', 'thakkali', 'టమాటా', 'టమాట', 'టొమాటో', 'టమోటా', 'టమోటాలు'],
  ['onion', 'onions', 'ullipaya', 'ullipayalu', 'ulli', 'pyaz', 'pyaaz', 'ఉల్లిపాయ', 'ఉల్లిపాయలు', 'ఉల్లి'],
  ['potato', 'potatoes', 'aloo', 'alu', 'bangaladumpa', 'bangala dumpa', 'urlagadda', 'బంగాళదుంప', 'ఆలూ', 'ఆలుగడ్డ'],
  ['milk', 'palu', 'paalu', 'doodh', 'పాలు'],
  ['curd', 'perugu', 'dahi', 'yogurt', 'పెరుగు'],
  ['rice', 'biyyam', 'biyyamu', 'chawal', 'బియ్యం'],
  ['oil', 'nune', 'noone', 'tel', 'నూనె'],
  ['sugar', 'chakkera', 'cheeni', 'shakkar', 'చక్కెర', 'పంచదార', 'panchadara'],
  ['salt', 'uppu', 'namak', 'ఉప్పు'],
  ['egg', 'eggs', 'guddu', 'gudlu', 'kodiguddu', 'anda', 'గుడ్డు', 'గుడ్లు'],
  ['chilli', 'chili', 'chillies', 'mirchi', 'mirapakaya', 'mirapakayalu', 'pachi mirchi', 'మిర్చి', 'మిరపకాయ', 'పచ్చిమిర్చి'],
  ['coriander', 'kothimeera', 'kothimira', 'dhaniya', 'cilantro', 'కొత్తిమీర'],
  ['curry leaves', 'karivepaku', 'karivepaaku', 'kadi patta', 'కరివేపాకు'],
  ['ginger', 'allam', 'adrak', 'అల్లం'],
  ['garlic', 'vellulli', 'velluli', 'lahsun', 'వెల్లుల్లి'],
  ['lemon', 'nimmakaya', 'nimbu', 'నిమ్మకాయ'],
  ['brinjal', 'eggplant', 'vankaya', 'baingan', 'వంకాయ'],
  ['lady finger', 'ladies finger', 'okra', 'bendakaya', 'bhindi', 'బెండకాయ'],
  ['cucumber', 'dosakaya', 'kheera', 'దోసకాయ'],
  ['carrot', 'carrots', 'gajar', 'క్యారెట్'],
  ['cabbage', 'kosu', 'క్యాబేజీ'],
  ['beans', 'chikkudu', 'చిక్కుడు', 'బీన్స్'],
  ['banana', 'arati pandu', 'aratipandu', 'kela', 'అరటిపండు', 'అరటి'],
  ['apple', 'seb', 'ఆపిల్'],
  ['atta', 'wheat flour', 'godhuma pindi', 'godhuma', 'గోధుమ పిండి'],
  ['maida', 'all purpose flour', 'మైదా'],
  ['rava', 'sooji', 'semolina', 'upma rava', 'రవ్వ'],
  ['toor dal', 'kandi pappu', 'kandipappu', 'arhar', 'కందిపప్పు'],
  ['moong dal', 'pesara pappu', 'pesarapappu', 'పెసరపప్పు'],
  ['chana dal', 'senaga pappu', 'senagapappu', 'శనగపప్పు'],
  ['urad dal', 'minapa pappu', 'minappappu', 'మినపప్పు'],
  ['dal', 'pappu', 'పప్పు'],
  ['groundnut', 'peanut', 'peanuts', 'palli', 'pallilu', 'verusenaga', 'పల్లీలు', 'వేరుశనగ'],
  ['tamarind', 'chintapandu', 'imli', 'చింతపండు'],
  ['jaggery', 'bellam', 'gud', 'బెల్లం'],
  ['turmeric', 'pasupu', 'haldi', 'పసుపు'],
  ['chilli powder', 'karam', 'karam podi', 'కారం'],
  ['mustard', 'avalu', 'rai', 'ఆవాలు'],
  ['cumin', 'jeelakarra', 'jeera', 'జీలకర్ర'],
  ['tea', 'tea powder', 'chai', 'టీ'],
  ['coffee', 'kaafi', 'కాఫీ'],
  ['bread', 'pav', 'బ్రెడ్'],
  ['butter', 'venna', 'వెన్న'],
  ['ghee', 'neyyi', 'nei', 'నెయ్యి'],
  ['paneer', 'cottage cheese', 'పనీర్'],
  ['soap', 'sabbu', 'సబ్బు'],
  ['detergent', 'washing powder', 'surf', 'బట్టల సబ్బు'],
  ['biscuit', 'biscuits', 'cookies', 'బిస్కెట్'],
  ['water', 'neellu', 'నీళ్ళు']
];

const SYN_INDEX = new Map();
for (const group of SYNONYMS) {
  const norm = group.map(norm_);
  for (const w of norm) SYN_INDEX.set(w, norm);
}

function norm_(s) {
  return String(s || '').toLowerCase().normalize('NFC')
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}
export const normalize = norm_;

function lev1(a, b) {
  // True if edit distance between a and b is at most 1 (fast check).
  if (a === b) return true;
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < la && j < lb) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (la > lb) i++; else if (lb > la) j++; else { i++; j++; }
  }
  return edits + (la - i) + (lb - j) <= 1;
}

/** Builds per-product searchable text once per catalog load. */
export function buildIndex(products, categories) {
  return products.map((p) => {
    const cat = categories[p.categoryId] || {};
    const text = norm_([p.name, p.nameTe, p.keywords, cat.name, cat.nameTe].join(' '));
    const name = norm_(p.name + ' ' + (p.nameTe || ''));
    const words = Array.from(new Set(text.split(' ').filter(Boolean)));
    return { p, text, name, words };
  });
}

function expand(term) {
  const out = new Set([term]);
  const syn = SYN_INDEX.get(term);
  if (syn) syn.forEach((w) => out.add(w));
  // Prefix of a known word ("tama" -> tomato group)
  if (!syn && term.length >= 3) {
    for (const [w, g] of SYN_INDEX) if (w.startsWith(term)) g.forEach((x) => out.add(x));
  }
  return Array.from(out);
}

/** Returns products ranked by relevance. */
export function search(index, rawQuery, limit = 60) {
  const q = norm_(rawQuery);
  if (!q) return [];
  const phraseVariants = expand(q);
  const terms = q.split(' ').filter(Boolean);
  const scored = [];
  for (const row of index) {
    let score = 0;
    for (const v of phraseVariants) {
      if (row.name.startsWith(v)) score = Math.max(score, 100);
      else if (row.name.includes(v)) score = Math.max(score, 80);
      else if (row.text.includes(v)) score = Math.max(score, 60);
    }
    if (score === 0 && terms.length) {
      let matched = 0;
      for (const t of terms) {
        const variants = expand(t);
        let hit = false;
        for (const v of variants) {
          if (row.text.includes(v)) { hit = true; break; }
        }
        if (!hit && t.length >= 4) hit = row.words.some((w) => w.length >= 4 && lev1(w.slice(0, t.length + 1), t) || lev1(w, t));
        if (hit) matched++;
      }
      if (matched === terms.length) score = 40 + matched;
      else if (matched > 0 && terms.length > 1) score = 10 + matched;
    }
    if (score > 0) {
      if (row.p.inStock) score += 5;
      if (row.p.bestseller) score += 2;
      scored.push([score, row.p]);
    }
  }
  scored.sort((a, b) => b[0] - a[0] || a[1].name.localeCompare(b[1].name));
  return scored.slice(0, limit).map((x) => x[1]);
}
