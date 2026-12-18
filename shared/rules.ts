/**
 * Offline rule parser: turns plain-English seating wishes into constraints.
 * Used when Amazon Bedrock is not configured, and as a safety net for its output.
 *
 *   "Keep Ramesh uncle and Suresh uncle apart"
 *   "Seat Priya with Ananya"
 *   "Dadi and Nani near the stage"
 *   "Keep Kamala Kapoor away from the door"
 */
import type { Constraint, Guest } from './types';

const HONORIFICS = new Set([
  'uncle', 'aunty', 'auntie', 'aunt', 'ji', 'dadi', 'dada', 'nani', 'nana', 'mama', 'mami', 'chacha', 'chachi',
  'bua', 'mausi', 'mausa', 'tauji', 'taiji', 'bhaiya', 'bhai', 'didi', 'anna', 'akka', 'amma', 'appa', 'ajji', 'ajja',
  'sir', 'madam', 'mr', 'mrs', 'ms', 'dr', 'the', 'our', 'my', 'both',
]);

const ELDER_WORDS = new Set([
  'uncle', 'aunty', 'auntie', 'aunt', 'dadi', 'dada', 'nani', 'nana', 'mama', 'mami', 'chacha', 'chachi', 'bua',
  'mausi', 'mausa', 'tauji', 'taiji', 'ajji', 'ajja', 'amma', 'appa',
]);

const norm = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);

export interface ParseResult {
  constraints: Constraint[];
  unmatched: string[]; // phrases or names we could not resolve
}

let counter = 0;
const newId = () => `c${Date.now().toString(36)}${(counter++).toString(36)}`;

/** Find the single guest a short phrase refers to. */
export function matchGuest(phrase: string, guests: Guest[]): Guest | null {
  const raw = norm(phrase);
  const tokens = raw.filter((t) => !HONORIFICS.has(t));
  const words = tokens.length ? tokens : raw; // "Dadi" alone: match on the honorific itself
  if (!words.length) return null;

  let best: Guest[] = [];
  let bestScore = 0;
  for (const g of guests) {
    const nameTokens = norm(`${g.name} ${g.family}`);
    let score = 0;
    for (const w of words) if (nameTokens.includes(w)) score++;
    if (score === 0 || score < words.length) continue; // every word must match
    if (score > bestScore) {
      bestScore = score;
      best = [g];
    } else if (score === bestScore) best.push(g);
  }
  if (best.length === 1) return best[0];
  if (best.length > 1) {
    // prefer an exact name match
    const exact = best.filter((g) => norm(g.name).join(' ') === words.join(' '));
    if (exact.length === 1) return exact[0];
    // "Ramesh uncle" / "Kamala dadi" -> prefer the elder
    if (raw.some((t) => ELDER_WORDS.has(t))) {
      const elders = best.filter((g) => g.tags.includes('elder'));
      if (elders.length === 1) return elders[0];
    }
  }
  return null;
}

/** Guests a phrase could refer to (for "did you mean…" hints). */
export function candidates(phrase: string, guests: Guest[]): Guest[] {
  const words = norm(phrase).filter((t) => !HONORIFICS.has(t));
  if (!words.length) return [];
  return guests.filter((g) => {
    const nt = norm(`${g.name} ${g.family}`);
    return words.every((w) => nt.includes(w));
  });
}

function splitList(s: string): string[] {
  return s
    .split(/\s*(?:,|\band\b|&|\+)\s*/i)
    .map((x) => x.trim())
    .filter(Boolean);
}

export function parseRulesOffline(text: string, guests: Guest[]): ParseResult {
  const constraints: Constraint[] = [];
  const unmatched: string[] = [];
  const sentences = text
    .split(/[\n.;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const resolve = (phrase: string): Guest | null => {
    const g = matchGuest(phrase, guests);
    if (!g) {
      const c = candidates(phrase, guests);
      unmatched.push(
        c.length > 1
          ? `"${phrase.trim()}" matches ${c.length} guests (${c.slice(0, 3).map((x) => x.name).join(', ')}${c.length > 3 ? '…' : ''}) — use the full name`
          : `"${phrase.trim()}" — no guest with that name`,
      );
    }
    return g;
  };

  const pairRule = (type: 'apart' | 'together', left: string, right: string, note: string) => {
    const A = resolve(left);
    const B = resolve(right);
    if (A && B && A.id !== B.id) constraints.push({ id: newId(), type, a: A.id, b: B.id, note });
  };

  const groupRule = (type: 'apart' | 'together', list: string, note: string) => {
    const people = splitList(list).map(resolve).filter((g): g is Guest => !!g);
    for (let x = 0; x < people.length; x++)
      for (let y = x + 1; y < people.length; y++)
        if (people[x].id !== people[y].id)
          constraints.push({ id: newId(), type, a: people[x].id, b: people[y].id, note });
  };

  const singleRule = (type: 'warm' | 'nearStage', list: string, note: string) => {
    for (const p of splitList(list)) {
      const g = resolve(p);
      if (g) constraints.push({ id: newId(), type, guest: g.id, note });
    }
  };

  for (const s0 of sentences) {
    const s = s0.replace(/^(please|pls|plz)\s+/i, '');
    let m: RegExpMatchArray | null;

    if ((m = s.match(/^(?:keep|seat|put)?\s*(.+?)\s+(?:apart|separately|at (?:separate|different) tables|away from each other)$/i))) {
      groupRule('apart', m[1], s0);
    } else if ((m = s.match(/^(?:separate|don'?t seat|do not seat|never seat)\s+(.+?)\s+(?:with|from|near)\s+(.+)$/i))) {
      pairRule('apart', m[1], m[2], s0);
    } else if ((m = s.match(/^(?:separate)\s+(.+)$/i))) {
      groupRule('apart', m[1], s0);
    } else if ((m = s.match(/^(.+?)\s+(?:should not|shouldn'?t|must not|mustn'?t|can'?t|cannot|won'?t)\s+sit\s+(?:with|near|next to|beside)\s+(.+)$/i))) {
      pairRule('apart', m[1], m[2], s0);
    } else if ((m = s.match(/^(?:keep|seat|put)?\s*(.+?)\s+together$/i))) {
      groupRule('together', m[1], s0);
    } else if ((m = s.match(/^(.+?)\s+(?:near|close to|in front of|by|next to)\s+(?:the\s+)?(?:stage|mandap|couple)$/i))) {
      singleRule('nearStage', m[1].replace(/^(?:keep|seat|put)\s+/i, ''), s0);
    } else if ((m = s.match(/^(.+?)\s+(?:away from|far from|out of|not near)\s+(?:the\s+)?(?:draught|draft|door|doors|entrance|cold|wind|breeze|ac|fans?)$/i))) {
      singleRule('warm', m[1].replace(/^(?:keep|seat|put)\s+/i, ''), s0);
    } else if ((m = s.match(/^(?:keep|seat|put)?\s*(.+?)\s+(?:in|at)\s+(?:a\s+)?warm(?:\s+(?:spot|table|place|area))?$/i))) {
      singleRule('warm', m[1], s0);
    } else if ((m = s.match(/^(?:seat|put)\s+(.+?)\s+(?:with|next to|beside|alongside)\s+(.+)$/i))) {
      pairRule('together', m[1], m[2], s0);
    } else {
      unmatched.push(`"${s0}" — couldn't understand this rule`);
    }
  }
  return { constraints, unmatched: [...new Set(unmatched)] };
}

/** Validate constraints that came from an LLM: drop anything that points at unknown guests. */
export function sanitizeConstraints(raw: unknown, guests: Guest[]): Constraint[] {
  if (!Array.isArray(raw)) return [];
  const ids = new Set(guests.map((g) => g.id));
  const out: Constraint[] = [];
  for (const r of raw as Record<string, unknown>[]) {
    if (!r || typeof r !== 'object') continue;
    const note = typeof r.note === 'string' ? r.note : undefined;
    if ((r.type === 'apart' || r.type === 'together') && ids.has(String(r.a)) && ids.has(String(r.b)) && r.a !== r.b) {
      out.push({ id: newId(), type: r.type, a: String(r.a), b: String(r.b), note });
    } else if ((r.type === 'warm' || r.type === 'nearStage') && ids.has(String(r.guest))) {
      out.push({ id: newId(), type: r.type, guest: String(r.guest), note });
    }
  }
  return out;
}
