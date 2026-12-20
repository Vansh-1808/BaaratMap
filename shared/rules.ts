/**
 * Plain-language seating wishes → reviewable rule DRAFTS.
 *
 * Nothing here adds a rule by itself. The planner sees each draft (type, people, hard/soft,
 * the source text) and approves, corrects or rejects it. Name resolution is done LOCALLY:
 * Bedrock (when used) only extracts structure + name phrases from the planner's text and
 * never receives the guest list.
 *
 * Supported offline: English, romanised Hindi (Hinglish) and common Hindi-script wording for
 * apart / together / warm / near stage.
 *   "Keep Ramesh uncle and Suresh uncle apart"
 *   "Dadi ko heater ke paas bithao, aur Ramesh uncle aur Suresh uncle ko alag tables pe bithana"
 *   "दादी को हीटर के पास बिठाओ"
 */
import { z } from 'zod';
import type { Constraint, ConstraintType, Guest, Priority } from './types';
import { defaultPriority } from './types';
import { familyKey } from './units';

const HONORIFICS = new Set([
  'uncle', 'aunty', 'auntie', 'aunt', 'ji', 'dadi', 'dada', 'nani', 'nana', 'mama', 'mami', 'chacha', 'chachi',
  'bua', 'mausi', 'mausa', 'tauji', 'taiji', 'bhaiya', 'bhai', 'didi', 'anna', 'akka', 'amma', 'appa', 'ajji', 'ajja',
  'mummy', 'mumma', 'maa', 'papa', 'sir', 'madam', 'mr', 'mrs', 'ms', 'dr', 'the', 'our', 'my', 'both', 'ko', 'ke', 'ki', 'ka', 'wale', 'wali',
]);
const KINSHIP_ELDER = new Set(['uncle', 'aunty', 'auntie', 'aunt', 'dadi', 'dada', 'nani', 'nana', 'mama', 'mami', 'chacha', 'chachi', 'bua', 'mausi', 'mausa', 'tauji', 'taiji', 'ajji', 'ajja', 'amma', 'appa', 'mummy', 'mumma', 'maa', 'papa']);
const GRANDPARENT = new Set(['dadi', 'dada', 'nani', 'nana', 'ajji', 'ajja']);

// Hindi-script words used in seating wishes, mapped to the romanised words the patterns use.
// Names are left as written, so they match a guest list kept in the same script.
const HINDI: Record<string, string> = Object.fromEntries(
  (
    'दादी dadi|दादा dada|नानी nani|नाना nana|चाचा chacha|चाची chachi|मामा mama|मामी mami|बुआ bua|मौसी mausi|मौसा mausa|' +
    'अंकल uncle|आंटी aunty|मम्मी mummy|माँ maa|मां maa|पापा papa|जी ji|को ko|के ke|की ki|का ka|और aur|से se|पर par|पे pe|में mein|' +
    'हीटर heater|पास paas|गरम garam|गर्म garam|जगह jagah|ठंड thand|हवा hawa|दरवाजे darwaze|दरवाजा darwaza|गेट gate|दूर door|' +
    'स्टेज stage|मंडप mandap|मंच manch|सामने saamne|आगे aage|अलग alag|एक ek|ही hi|साथ saath|टेबल table|मेज table|' +
    'मत mat|नहीं nahi|न na|जरूर zaroor|कृपया kripya|दो do|देना dena|बिठा bitha|बिठाओ bithao|बिठाना bithana|बिठाइए bithaiye|' +
    'बैठाओ baithao|बैठाना baithana|रखो rakho|रखना rakhna'
  )
    .split('|')
    .map((x) => x.split(' ')),
);
const stripNukta = (s: string) => s.normalize('NFD').replace(/\u093C/g, '').normalize('NFC');
export const romaniseHindi = (s: string) =>
  stripNukta(s).replace(/[\u0900-\u0963\u0970-\u097F]+/g, (w) => (Object.hasOwn(HINDI, w) ? HINDI[w] : w));

const norm = (s: string) =>
  romaniseHindi(s).toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);

export type DraftType = Exclude<ConstraintType, 'pin'>;

export interface RuleParticipant {
  phrase: string;
  guestId: string | null;
  candidates: string[]; // guest ids the phrase could mean (for the picker)
  suggested: boolean; // guestId is a guess that needs confirmation
}

export interface RuleDraft {
  id: string;
  type: DraftType;
  participants: RuleParticipant[];
  priority: Priority;
  priorityStated: boolean; // the text said "must" / "if possible"
  source: string;
  engine: 'bedrock' | 'offline' | 'manual';
}

export const draftStatus = (d: RuleDraft): 'ready' | 'needs_choice' | 'unmatched' => {
  if (d.participants.some((p) => !p.guestId && p.candidates.length === 0)) return 'unmatched';
  if (d.participants.some((p) => !p.guestId || p.suggested)) return 'needs_choice';
  const ids = d.participants.map((p) => p.guestId);
  if ((d.type === 'apart' || d.type === 'together') && new Set(ids).size < 2) return 'needs_choice';
  return 'ready';
};

export interface DraftParse {
  drafts: RuleDraft[];
  unsupported: string[]; // sentences we could not understand
  engine: 'bedrock' | 'offline';
}

let counter = 0;
const newId = (p = 'd') => `${p}${Date.now().toString(36)}${(counter++).toString(36)}`;

/** All guests a phrase could refer to, best first. */
export function candidates(phrase: string, guests: Guest[]): { ids: string[]; suggested: string | null } {
  const raw = norm(phrase);
  const words = raw.filter((t) => !HONORIFICS.has(t));
  const kin = raw.filter((t) => KINSHIP_ELDER.has(t));
  let pool: Guest[];
  if (!words.length) {
    // Only a relationship word ("Dadi"): never guess — offer elders (grandparent words) as choices.
    if (!kin.length) return { ids: [], suggested: null };
    pool = guests.filter((g) => g.tags.includes('elder'));
    if (kin.some((k) => GRANDPARENT.has(k))) pool = pool.length ? pool : guests;
    return { ids: pool.map((g) => g.id), suggested: null };
  }
  const scored: Array<{ g: Guest; s: number }> = [];
  for (const g of guests) {
    const nt = norm(`${g.name} ${g.family}`);
    const nameTokens = norm(g.name);
    if (!words.every((w) => nt.includes(w))) continue;
    const s = words.filter((w) => nameTokens.includes(w)).length * 2 + (nameTokens.join(' ') === words.join(' ') ? 5 : 0) + (kin.length && g.tags.includes('elder') ? 1 : 0);
    scored.push({ g, s });
  }
  scored.sort((a, b) => b.s - a.s);
  const ids = scored.map((x) => x.g.id);
  let suggested: string | null = null;
  if (scored.length > 1) {
    const exact = scored.filter((x) => norm(x.g.name).join(' ') === words.join(' '));
    if (exact.length === 1) suggested = exact[0].g.id;
    else if (kin.length) {
      const elders = scored.filter((x) => x.g.tags.includes('elder'));
      if (elders.length === 1) suggested = elders[0].g.id;
    }
  }
  return { ids, suggested };
}

function participant(phrase: string, guests: Guest[]): RuleParticipant {
  const c = candidates(phrase, guests);
  if (c.ids.length === 1) return { phrase, guestId: c.ids[0], candidates: c.ids, suggested: false };
  // An exact, unique full-name match (no relationship word) is unambiguous, not a guess.
  const words = norm(phrase);
  const exact = guests.filter((g) => norm(g.name).join(' ') === words.join(' '));
  if (exact.length === 1 && words.length >= 2) return { phrase, guestId: exact[0].id, candidates: c.ids.slice(0, 50), suggested: false };
  return { phrase, guestId: c.suggested, candidates: c.ids.slice(0, 50), suggested: !!c.suggested };
}

function splitList(s: string): string[] {
  return s
    .split(/\s*(?:,|\band\b|\baur\b|&|\+)\s*/i)
    .map((x) => x.trim())
    .filter(Boolean);
}

const HARD_WORDS = /\b(must|mandatory|definitely|never|zaroor|zaroori|hona hi chahiye|bilkul)\b/i;
// A negated wish is read without the negation and then reversed, so "never seat A with B" can
// never come out as "together".
const NEGATION = /\b(?:(?:must|should|can|could|will|would|do|does)\s*not|cannot|(?:mustn|shouldn|can|couldn|won|wouldn|don|doesn)'?t|never|not|mat|nahi|nahin|na(?=\s+(?:bi?th|baith|rakh)))\b/gi;
const SOFT_WORDS = /\b(if possible|prefer|preferably|ideally|try to|agar ho sake|ho sake to|koshish)\b/i;

function priorityFor(type: DraftType, text: string): { priority: Priority; stated: boolean } {
  text = romaniseHindi(text);
  if (HARD_WORDS.test(text)) return { priority: 'hard', stated: true };
  if (SOFT_WORDS.test(text)) return { priority: 'soft', stated: true };
  return { priority: defaultPriority(type), stated: false };
}

const MODAL = "(?:should|must|can|could|will|would|needs? to|wants? to|has to|have to|ought to)";
const strip = (s: string) =>
  s
    .replace(/^(please|pls|plz|kripya|zara)\s+/i, '')
    .replace(new RegExp(SOFT_WORDS, 'gi'), ' ')
    .replace(new RegExp(HARD_WORDS, 'gi'), ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:make sure|ensure)(?:\s+that)?\s+/i, '')
    .replace(/^(?:keep|seat|put|let)\s+/i, '')
    // "A should sit with B" → "A with B"
    .replace(new RegExp(`\\s+(?:${MODAL}\\s+)?(?:(?:be|get)\\s+)?(?:sit|sits|sitting|seat|seated|placed|kept|put)\\b`, 'gi'), '')
    .replace(new RegExp(`\\s+${MODAL}\\s+(?=(?:be|share)\\b)`, 'gi'), ' ')
    .replace(/\s+be\s+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const COLD_PLACE = '(?:draught|draft|doors?|entrance|gate|cold|wind|breeze|ac|fans?)';

/** Sentence → (type, people phrases). Returns null if not understood. */
export function extractStructure(sentence: string): { type: DraftType; people: string[] } | null {
  const text = romaniseHindi(sentence).replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();
  const negations = text.match(NEGATION)?.length ?? 0;
  if (negations > 1) return null; // "don't … never …" is too easy to misread
  const r = matchWish(strip(text.replace(NEGATION, ' ')), /\b(?:seat|seated|sit|sits|sitting|put|keep|kept|placed|let|share)\b/i.test(text));
  if (!r) return null;
  if (r.type === 'cold') return negations ? { type: 'warm', people: r.people } : null;
  if (!negations) return { type: r.type, people: r.people };
  if (r.type === 'together') return { type: 'apart', people: r.people };
  if (r.type === 'apart') return { type: 'together', people: r.people };
  return null; // "not near the stage" is not a rule we have
}

/** Positive wishes only. `seating` = the sentence talks about seating, so "A with B" means a table. */
function matchWish(s: string, seating: boolean): { type: DraftType | 'cold'; people: string[] } | null {
  let m: RegExpMatchArray | null;
  const people = (x: string) => splitList(x.replace(/\s+ko$/i, '').replace(/^(the|our|my)\s+/i, ''));
  const V = '(?:bithao|bithana|bitha do|bitha dena|bithaiye|bithayein|rakho|rakhna|rakhiye|baithao|baithana|baithenge|baithein|do|dena|dijiye)';
  const on = (src: string) => s.match(new RegExp(`^${src}$`, 'i'));
  // ---- Hinglish ----
  if ((m = on(`(.+?)\\s+(?:ko\\s+)?(?:alag[- ]alag|alag|door[- ]door)(?:\\s+(?:tables?|rows?|lines?|chairs?|mez|jagah))?(?:\\s+(?:pe|par|mein|me))?(?:\\s+${V})?`))) return { type: 'apart', people: people(m[1]) };
  if ((m = on(`(.+?)\\s+(?:ko\\s+)?(?:heater|angeethi|garam\\s+jagah|garmi)\\s*(?:ke|ki|wali)?\\s*(?:paas|pass|nazdeek|jagah)?(?:\\s+(?:pe|par|mein|me))?(?:\\s+${V})?`))) return { type: 'warm', people: people(m[1]) };
  if ((m = on(`(.+?)\\s+(?:ko\\s+)?(?:darwaze|darwaza|gate|hawa|thand)\\s+(?:se\\s+)?(?:door|dur)(?:\\s+${V})?`))) return { type: 'warm', people: people(m[1]) };
  if ((m = on(`(.+?)\\s+(?:ko\\s+)?(?:darwaze|darwaza|gate)\\s+ke\\s+(?:paas|pass|nazdeek)(?:\\s+${V})?`))) return { type: 'cold', people: people(m[1]) };
  if ((m = on(`(.+?)\\s+(?:ko\\s+)?(?:stage|mandap|manch)\\s+(?:ke\\s+)?(?:paas|pass|aage|saamne|nazdeek)(?:\\s+${V})?`))) return { type: 'nearStage', people: people(m[1]) };
  if ((m = on(`(.+?)\\s+ko\\s+(.+?)\\s+ke\\s+(?:saath|sath|paas|pass)(?:\\s+${V})?`))) return { type: 'together', people: [...people(m[1]), ...people(m[2])] };
  if ((m = on(`(.+?)\\s+(?:ko\\s+)?(?:ek\\s+saath|saath\\s+mein|saath|sath|(?:ek|same)\\s+(?:hi\\s+)?table\\s+(?:pe|par))(?:\\s+${V})?`))) return { type: 'together', people: people(m[1]) };
  // ---- English ----
  if ((m = on(`(.+?)\\s+(?:apart|separately|(?:at|on|in) (?:separate|different) (?:tables|rows|lines)|away from each other)`))) return { type: 'apart', people: people(m[1]) };
  if ((m = on(`separate\\s+(.+?)\\s+(?:from|and)\\s+(.+)`))) return { type: 'apart', people: [...people(m[1]), ...people(m[2])] };
  if ((m = on(`separate\\s+(.+)`))) return { type: 'apart', people: people(m[1]) };
  if ((m = on(`(.+?)\\s+(?:near|close to|in front of|by|next to)\\s+(?:the\\s+)?(?:stage|mandap|couple)`))) return { type: 'nearStage', people: people(m[1]) };
  if ((m = on(`(.+?)\\s+(?:away from|far from|out of)\\s+(?:the\\s+)?${COLD_PLACE}`))) return { type: 'warm', people: people(m[1]) };
  if ((m = on(`(.+?)\\s+(?:near|next to|close to|by|in)\\s+(?:the\\s+|a\\s+)?${COLD_PLACE}`))) return { type: 'cold', people: people(m[1]) };
  if ((m = on(`(.+?)\\s+(?:near|next to|close to|by)\\s+(?:a\\s+|the\\s+)?heaters?`))) return { type: 'warm', people: people(m[1]) };
  if ((m = on(`(.+?)\\s+(?:in|at)\\s+(?:a\\s+)?warm(?:\\s+(?:spot|table|place|area|seat))?`))) return { type: 'warm', people: people(m[1]) };
  if ((m = on(`(.+?)\\s+(?:away|far)\\s+from\\s+(.+)`))) return { type: 'apart', people: [...people(m[1]), ...people(m[2])] };
  const table = '(?:share|at|on)\\s+(?:a|one|the|the same|same)\\s+table';
  if ((m = on(`(.+?)\\s+${table}\\s+(?:with|as)\\s+(.+)`))) return { type: 'together', people: [...people(m[1]), ...people(m[2])] };
  if ((m = on(`(.+?)\\s+(?:together|${table})`))) return { type: 'together', people: people(m[1]) };
  if (seating && (m = on(`(.+?)\\s+(?:together with|with|near|next to|beside|alongside)\\s+(.+)`))) return { type: 'together', people: [...people(m[1]), ...people(m[2])] };
  return null;
}

export function splitSentences(text: string): string[] {
  return text
    .split(/[\n.;।]+|,\s*(?=(?:aur|and|also|phir)\s)/i)
    .map((s) => s.replace(/^\s*(?:aur|and|also|phir)\s+/i, '').trim())
    .filter((s) => s.length > 0)
    .slice(0, 60);
}

export function parseRuleDrafts(text: string, guests: Guest[]): DraftParse {
  const attending = guests.filter((g) => g.rsvp !== 'no');
  const drafts: RuleDraft[] = [];
  const unsupported: string[] = [];
  for (const sentence of splitSentences(text)) {
    const st = extractStructure(sentence);
    if (!st || !st.people.length) {
      unsupported.push(sentence);
      continue;
    }
    drafts.push(buildDraft(st.type, st.people, sentence, attending, 'offline'));
  }
  return { drafts, unsupported, engine: 'offline' };
}

/** "the Iyer family" → everyone in it, but only when exactly one household matches. */
function household(phrase: string, guests: Guest[]): RuleParticipant[] | null {
  const m = romaniseHindi(phrase).match(/^(?:the\s+)?(.+?)\s+(?:family|parivar|household)$/i);
  if (!m) return null;
  const words = norm(m[1]);
  const members = guests.filter((g) => words.every((w) => norm(g.family).includes(w)));
  if (!words.length || !members.length || members.length > 40 || new Set(members.map(familyKey)).size > 1) return null;
  return members.map((g) => ({ phrase: g.name, guestId: g.id, candidates: [g.id], suggested: false }));
}

export function buildDraft(type: DraftType, people: string[], source: string, guests: Guest[], engine: RuleDraft['engine'], priority?: Priority | null): RuleDraft {
  const pr = priority ? { priority, stated: true } : priorityFor(type, source);
  const each = type === 'warm' || type === 'nearStage'; // one rule per person, so a household can be listed
  const participants = people.slice(0, 12).flatMap((p) => (each ? household(p, guests) : null) ?? [participant(p, guests)]);
  return {
    id: newId(),
    type,
    participants,
    priority: pr.priority,
    priorityStated: pr.stated,
    source: source.slice(0, 500),
    engine,
  };
}

/** Schema for what Bedrock is allowed to return (structure + phrases only). */
export const BedrockRulesSchema = z.object({
  rules: z
    .array(
      z.object({
        type: z.enum(['apart', 'together', 'warm', 'nearStage']),
        people: z.array(z.string().min(1).max(80)).min(1).max(12),
        priority: z.enum(['hard', 'soft']).nullable().optional(),
        source: z.string().max(500).default(''),
      }),
    )
    .max(60),
  unsupported: z.array(z.string().max(500)).max(60).default([]),
});

export function draftsFromStructured(raw: unknown, guests: Guest[]): DraftParse | null {
  const r = BedrockRulesSchema.safeParse(raw);
  if (!r.success) return null;
  const attending = guests.filter((g) => g.rsvp !== 'no');
  return {
    drafts: r.data.rules.map((x) => buildDraft(x.type, x.people, x.source, attending, 'bedrock', x.priority ?? null)),
    unsupported: r.data.unsupported,
    engine: 'bedrock',
  };
}

/** Approved drafts → constraints (groups become pairwise rules). Throws if a draft is not ready. */
export function draftToConstraints(d: RuleDraft): Constraint[] {
  if (draftStatus(d) !== 'ready') throw new Error('Rule still needs a choice');
  const ids = [...new Set(d.participants.map((p) => p.guestId!))];
  const note = d.source;
  if (d.type === 'apart' || d.type === 'together') {
    const out: Constraint[] = [];
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) out.push({ id: newId('c'), type: d.type, a: ids[i], b: ids[j], priority: d.priority, note });
    return out;
  }
  return ids.map((g) => ({ id: newId('c'), type: d.type, guest: g, priority: d.priority, note }) as Constraint);
}

// ------------------------------------------------------------------
// v1 compatibility (legacy regression suite): auto-accept only fully resolved drafts.
export interface ParseResult {
  constraints: Constraint[];
  unmatched: string[];
}
export function parseRulesOffline(text: string, guests: Guest[]): ParseResult {
  const p = parseRuleDrafts(text, guests);
  const constraints: Constraint[] = [];
  const unmatched = [...p.unsupported];
  for (const d of p.drafts) {
    if (draftStatus(d) === 'ready') constraints.push(...draftToConstraints(d));
    else unmatched.push(d.source);
  }
  return { constraints, unmatched };
}
export function matchGuest(phrase: string, guests: Guest[]): Guest | null {
  const c = candidates(phrase, guests);
  return c.ids.length === 1 ? guests.find((g) => g.id === c.ids[0]) ?? null : null;
}
