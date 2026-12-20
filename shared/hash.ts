/** Deterministic JSON (sorted keys) so the same input always hashes the same. */
export function stableStringify(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`)
    .join(',')}}`;
}

/** 64-bit FNV-1a (as two 32-bit halves) — a change detector, not a security hash. */
export function fnv64(s: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x01000193 ^ (i & 0xff)) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

/** Hash of everything that affects a plan. Any edit to guests, RSVPs, tables, venue, rules or settings changes it. */
export function inputHash(input: { guests: unknown; tables: unknown; constraints: unknown; settings: unknown; venue?: unknown; seating?: { mode: string; chairs?: unknown } }): string {
  const { guests, tables, constraints, settings, venue, seating } = input;
  const s = settings as Record<string, unknown>;
  // seed/effort/maxMs/mode change how we search, not what a valid plan is.
  const { seed: _s, effort: _e, maxMs: _m, mode: _mo, ...semantic } = s ?? {};
  // Chair layout counts only while it is in use, so every Table Mode hash is the same as before Chair Mode existed.
  const chair = seating?.mode === 'chair' ? { chairs: seating.chairs } : {};
  return fnv64(stableStringify({ guests, tables, constraints, settings: semantic, venue: venue ?? null, ...chair }));
}
