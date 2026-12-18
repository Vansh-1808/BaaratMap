import type { Guest, GuestTag, Rsvp } from './types';
import { GUEST_TAGS, LIMITS } from './types';
import { fnv64 } from './hash';

/** Minimal RFC-4180 CSV parser (quoted fields, escaped quotes, commas/newlines inside quotes). */
export function parseCsv(text: string): { rows: string[][]; lineOf: number[] } {
  const rows: string[][] = [];
  const lineOf: number[] = [];
  let row: string[] = [];
  let field = '';
  let q = false;
  let line = 1;
  let rowStart = 1;
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // BOM from Excel
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') q = false;
      else {
        if (c === '\n') line++;
        field += c;
      }
    } else if (c === '"') q = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      if (row.some((x) => x.trim() !== '')) {
        rows.push(row);
        lineOf.push(rowStart);
      }
      row = [];
      field = '';
      line++;
      rowStart = line;
    } else field += c;
  }
  row.push(field);
  if (row.some((x) => x.trim() !== '')) {
    rows.push(row);
    lineOf.push(rowStart);
  }
  return { rows, lineOf };
}

export interface CsvProblem {
  line: number; // 1-based line in the file
  field?: string;
  message: string;
}

export interface CsvImport {
  guests: Guest[];
  errors: CsvProblem[]; // rows rejected
  warnings: CsvProblem[]; // rows accepted with a fix
  stats: { rows: number; accepted: number; rejected: number; attending: number };
}

// Control characters and bidi overrides that can disguise text.
// eslint-disable-next-line no-control-regex
const UNSAFE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g;
export const cleanText = (s: string) => s.replace(UNSAFE, '').replace(/\s+/g, ' ').trim();

/** Stable id from name + family so re-importing the same list keeps the same ids (and their seats). */
export function stableGuestId(name: string, family: string, dup: number): string {
  return `g_${fnv64(`${name.toLowerCase()}|${family.toLowerCase()}|${dup}`).slice(0, 12)}`;
}

/**
 * Expected header: name,family,side,tags,rsvp (optional: id). tags separated by ";".
 * Returns accepted guests plus row-numbered errors/warnings for the import preview.
 */
export function importGuestsCsv(text: string): CsvImport {
  const errors: CsvProblem[] = [];
  const warnings: CsvProblem[] = [];
  if (text.length > LIMITS.maxCsvBytes) {
    return { guests: [], errors: [{ line: 0, message: `File is larger than ${Math.round(LIMITS.maxCsvBytes / 1000)} KB.` }], warnings, stats: { rows: 0, accepted: 0, rejected: 0, attending: 0 } };
  }
  const { rows, lineOf } = parseCsv(text);
  if (!rows.length) return { guests: [], errors: [{ line: 0, message: 'The file is empty.' }], warnings, stats: { rows: 0, accepted: 0, rejected: 0, attending: 0 } };

  const header = rows[0].map((h) => cleanText(h).toLowerCase());
  const hasHeader = header.includes('name');
  if (!hasHeader) warnings.push({ line: 1, message: 'No header row found; assuming columns name,family,side,tags,rsvp.' });
  const col = (n: string, fallback: number) => (hasHeader ? header.indexOf(n) : fallback);
  const ci = { id: col('id', -1), name: col('name', 0), family: col('family', 1), side: col('side', 2), tags: col('tags', 3), rsvp: col('rsvp', 4) };
  const body = hasHeader ? rows.slice(1) : rows;
  const lines = hasHeader ? lineOf.slice(1) : lineOf;
  if (body.length > LIMITS.maxGuests) {
    errors.push({ line: 0, message: `${body.length} rows; the limit is ${LIMITS.maxGuests} guests.` });
    return { guests: [], errors, warnings, stats: { rows: body.length, accepted: 0, rejected: body.length, attending: 0 } };
  }

  const guests: Guest[] = [];
  const ids = new Set<string>();
  const dupCount = new Map<string, number>();
  body.forEach((r, k) => {
    const line = lines[k];
    const get = (key: keyof typeof ci) => (ci[key] >= 0 ? cleanText(r[ci[key]] ?? '') : '');
    const name = get('name');
    if (!name) {
      errors.push({ line, field: 'name', message: 'Missing name — row skipped.' });
      return;
    }
    if (name.length > LIMITS.maxNameLength) {
      errors.push({ line, field: 'name', message: `Name longer than ${LIMITS.maxNameLength} characters — row skipped.` });
      return;
    }
    const family = get('family').slice(0, LIMITS.maxNameLength) || name;

    const sideRaw = get('side').toLowerCase();
    let side: Guest['side'] = 'both';
    if (sideRaw === 'bride' || sideRaw === 'groom' || sideRaw === 'both') side = sideRaw;
    else if (sideRaw) warnings.push({ line, field: 'side', message: `Unknown side "${sideRaw}" — using "both".` });

    const tags: GuestTag[] = [];
    for (const t of get('tags').toLowerCase().split(/[;|/ ]+/).map((x) => x.trim()).filter(Boolean)) {
      if ((GUEST_TAGS as string[]).includes(t)) {
        if (!tags.includes(t as GuestTag)) tags.push(t as GuestTag);
      } else warnings.push({ line, field: 'tags', message: `Unknown tag "${t}" ignored (allowed: ${GUEST_TAGS.join(', ')}).` });
    }

    const rsvpRaw = get('rsvp').toLowerCase();
    let rsvp: Rsvp = 'yes';
    if (rsvpRaw === 'yes' || rsvpRaw === 'no' || rsvpRaw === 'maybe') rsvp = rsvpRaw;
    else if (rsvpRaw === 'y') rsvp = 'yes';
    else if (rsvpRaw === 'n') rsvp = 'no';
    else if (rsvpRaw) warnings.push({ line, field: 'rsvp', message: `Unknown RSVP "${rsvpRaw}" — treated as "yes". Check this guest.` });

    let id = get('id');
    if (id) {
      if (!/^[A-Za-z0-9_.:-]{1,64}$/.test(id)) {
        errors.push({ line, field: 'id', message: `Invalid id "${id}" (letters, digits, _ . : - only) — row skipped.` });
        return;
      }
      if (ids.has(id)) {
        errors.push({ line, field: 'id', message: `Duplicate id "${id}" — row skipped.` });
        return;
      }
    } else {
      const key = `${name.toLowerCase()}|${family.toLowerCase()}`;
      const dup = dupCount.get(key) ?? 0;
      dupCount.set(key, dup + 1);
      if (dup > 0) warnings.push({ line, field: 'name', message: `"${name}" appears more than once in family "${family}" — kept as a separate guest.` });
      id = stableGuestId(name, family, dup);
    }
    ids.add(id);
    guests.push({ id, name, family, side, tags, rsvp });
  });

  return {
    guests,
    errors,
    warnings,
    stats: { rows: body.length, accepted: guests.length, rejected: body.length - guests.length, attending: guests.filter((g) => g.rsvp !== 'no').length },
  };
}

/** v1 API: import and return only the accepted guests. */
export function guestsFromCsv(text: string): Guest[] {
  return importGuestsCsv(text).guests;
}

/**
 * Spreadsheet-safe cell: neutralises formula injection (=, +, -, @, tab, CR at the start)
 * and quotes commas, quotes and newlines.
 */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const csvRow = (cells: unknown[]) => cells.map(csvCell).join(',');

export function guestsToCsv(guests: Guest[]): string {
  const lines = [csvRow(['id', 'name', 'family', 'side', 'tags', 'rsvp'])];
  for (const g of guests) lines.push(csvRow([g.id, g.name, g.family, g.side, g.tags.join(';'), g.rsvp]));
  return lines.join('\n');
}

export const CSV_TEMPLATE = [
  'name,family,side,tags,rsvp',
  'Example Elder,Sharma (Delhi),bride,elder,yes',
  'Example Wheelchair User,Sharma (Delhi),bride,elder;wheelchair,yes',
  'Example Child,Sharma (Delhi),bride,kid,maybe',
  '"Verma, Anil",Verma,groom,,no',
].join('\n');
