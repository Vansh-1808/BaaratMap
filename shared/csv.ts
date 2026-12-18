import type { Guest, GuestTag, Rsvp } from './types';

const TAGS: GuestTag[] = ['elder', 'wheelchair', 'vip', 'kid'];

/** Minimal CSV parser (handles quoted fields and commas inside quotes). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  row.push(field);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

/**
 * Expected header: name,family,side,tags,rsvp
 * tags are separated by ";" e.g. "elder;wheelchair". Missing columns get sensible defaults.
 */
export function guestsFromCsv(text: string): Guest[] {
  const rows = parseCsv(text);
  if (!rows.length) return [];
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const col = (name: string) => header.indexOf(name);
  const hasHeader = col('name') >= 0;
  const body = hasHeader ? rows.slice(1) : rows;
  const ci = {
    name: hasHeader ? col('name') : 0,
    family: hasHeader ? col('family') : 1,
    side: hasHeader ? col('side') : 2,
    tags: hasHeader ? col('tags') : 3,
    rsvp: hasHeader ? col('rsvp') : 4,
  };
  const get = (r: string[], k: keyof typeof ci) => (ci[k] >= 0 ? (r[ci[k]] ?? '').trim() : '');

  return body
    .filter((r) => get(r, 'name'))
    .map((r, idx) => {
      const sideRaw = get(r, 'side').toLowerCase();
      const rsvpRaw = get(r, 'rsvp').toLowerCase();
      const tags = get(r, 'tags')
        .toLowerCase()
        .split(/[;|/ ]+/)
        .map((t) => t.trim())
        .filter((t): t is GuestTag => (TAGS as string[]).includes(t));
      const rsvp: Rsvp = rsvpRaw === 'no' ? 'no' : rsvpRaw === 'maybe' ? 'maybe' : 'yes';
      return {
        id: `g${idx + 1}`,
        name: get(r, 'name'),
        family: get(r, 'family') || get(r, 'name'),
        side: sideRaw === 'bride' || sideRaw === 'groom' ? sideRaw : 'both',
        tags,
        rsvp,
      } satisfies Guest;
    });
}

export function guestsToCsv(guests: Guest[]): string {
  const esc = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const lines = ['name,family,side,tags,rsvp'];
  for (const g of guests) lines.push([g.name, g.family, g.side, g.tags.join(';'), g.rsvp].map(esc).join(','));
  return lines.join('\n');
}
