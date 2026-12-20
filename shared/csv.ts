import type { Guest, GuestTag, Rsvp } from './types';
import { GUEST_TAGS, LIMITS } from './types';
import { fnv64 } from './hash';

/** Minimal RFC-4180 CSV parser (quoted fields, escaped quotes, commas/newlines inside quotes). */
export function parseCsv(text: string, delimiter = ','): { rows: string[][]; lineOf: number[] } {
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
    else if (c === delimiter) {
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

// Column titles people actually use, compared after lower-casing and removing spaces and punctuation.
const HEADERS = {
  id: ['id', 'guestid'],
  name: ['name', 'guestname', 'guest', 'fullname', 'invitee', 'inviteename', 'naam', 'नाम'],
  firstName: ['firstname', 'givenname'],
  lastName: ['lastname', 'surname'],
  family: ['family', 'familyname', 'familygroup', 'household', 'householdname', 'parivar', 'परिवार'],
  side: ['side', 'brideorgroom', 'bridegroom', 'guestof', 'brideside', 'groomside'],
  tags: ['tags', 'tag', 'needs', 'specialneeds'],
  rsvp: ['rsvp', 'rsvpstatus', 'status', 'attending', 'attendance', 'coming', 'response'],
} as const;
type Column = keyof typeof HEADERS;
const COLUMNS = Object.keys(HEADERS) as Column[];
const headerKey = (h: string) => cleanText(h).toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');

function findColumns(row: string[]): Record<Column, number> {
  const keys = row.map(headerKey);
  const find = (c: Column) => {
    for (const alias of HEADERS[c]) if (keys.includes(alias)) return keys.indexOf(alias);
    return -1;
  };
  return Object.fromEntries(COLUMNS.map((c) => [c, find(c)])) as Record<Column, number>;
}
const recognised = (cols: Record<Column, number>) => COLUMNS.filter((c) => cols[c] >= 0).length;

/** Excel in many regions saves "CSV" with semicolons or tabs. The header row tells which one. */
function parseAnyDelimiter(text: string) {
  const tries = [',', ';', '\t'].map((d) => {
    const parsed = parseCsv(text, d);
    const first = parsed.rows[0] ?? [];
    return { ...parsed, known: recognised(findColumns(first)), width: first.length };
  });
  const byHeader = tries.reduce((best, t) => (t.known > best.known ? t : best));
  if (byHeader.known > 0) return byHeader;
  return tries.find((t) => t.width > 1) ?? tries[0]; // no header: tags also use ";", so a comma wins
}

const RSVP_WORDS: Record<string, Rsvp> = {
  yes: 'yes', y: 'yes', true: 'yes', attending: 'yes', confirmed: 'yes', accepted: 'yes', coming: 'yes', haan: 'yes',
  no: 'no', n: 'no', false: 'no', declined: 'no', 'not attending': 'no', 'not coming': 'no', regrets: 'no', nahi: 'no',
  maybe: 'maybe', tentative: 'maybe', pending: 'maybe', 'not sure': 'maybe',
};
const TAG_WORDS: Record<string, GuestTag> = { elders: 'elder', elderly: 'elder', senior: 'elder', child: 'kid', children: 'kid', kids: 'kid' };

/**
 * Expected header: name,family,side,tags,rsvp (optional: id). tags separated by ";".
 * Common variations ("Guest Name", "RSVP status") and semicolon or tab separators are accepted.
 * Returns accepted guests plus row-numbered errors/warnings for the import preview.
 */
export function importGuestsCsv(text: string): CsvImport {
  const errors: CsvProblem[] = [];
  const warnings: CsvProblem[] = [];
  if (text.length > LIMITS.maxCsvBytes) {
    return { guests: [], errors: [{ line: 0, message: `File is larger than ${Math.round(LIMITS.maxCsvBytes / 1000)} KB.` }], warnings, stats: { rows: 0, accepted: 0, rejected: 0, attending: 0 } };
  }
  if (/^(?:PK\u0003\u0004|%PDF)/.test(text) || text.includes('\u0000')) {
    return { guests: [], errors: [{ line: 0, message: 'This is not a CSV file. If it is an Excel sheet, open it and choose “Save as” or “Download”, then CSV (UTF-8).' }], warnings, stats: { rows: 0, accepted: 0, rejected: 0, attending: 0 } };
  }
  const { rows, lineOf } = parseAnyDelimiter(text);
  if (!rows.length) return { guests: [], errors: [{ line: 0, message: 'The file is empty.' }], warnings, stats: { rows: 0, accepted: 0, rejected: 0, attending: 0 } };

  const found = findColumns(rows[0]);
  const hasHeader = found.name >= 0 || found.firstName >= 0;
  if (!hasHeader && recognised(found) >= 2) {
    const n = rows.length - 1;
    return { guests: [], errors: [{ line: lineOf[0], field: 'name', message: 'No name column found. Give the column with guest names the title “name”.' }], warnings, stats: { rows: n, accepted: 0, rejected: n, attending: 0 } };
  }
  if (!hasHeader) warnings.push({ line: 1, message: 'No header row found; assuming columns name,family,side,tags,rsvp.' });
  const col = (n: Column, fallback: number) => (hasHeader ? found[n] : fallback);
  const ci = { id: col('id', -1), name: col('name', 0), family: col('family', 1), side: col('side', 2), tags: col('tags', 3), rsvp: col('rsvp', 4), firstName: col('firstName', -1), lastName: col('lastName', -1) };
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
    const name = get('name') || cleanText(`${get('firstName')} ${get('lastName')}`);
    if (!name) {
      errors.push({ line, field: 'name', message: 'Missing name — row skipped.' });
      return;
    }
    if (name.length > LIMITS.maxNameLength) {
      errors.push({ line, field: 'name', message: `Name longer than ${LIMITS.maxNameLength} characters — row skipped.` });
      return;
    }
    const family = (get('family') || get('lastName')).slice(0, LIMITS.maxNameLength) || name;

    const sideRaw = get('side').toLowerCase().replace(/(?:['’]s)?(?: side| family)?$/, '');
    let side: Guest['side'] = 'both';
    if (sideRaw === 'bride' || sideRaw === 'groom' || sideRaw === 'both') side = sideRaw;
    else if (sideRaw) warnings.push({ line, field: 'side', message: `Unknown side "${sideRaw}" — using "both".` });

    const tags: GuestTag[] = [];
    for (const t of get('tags').toLowerCase().split(/[;,|/ ]+/).filter(Boolean).map((x) => (Object.hasOwn(TAG_WORDS, x) ? TAG_WORDS[x] : x))) {
      if ((GUEST_TAGS as string[]).includes(t)) {
        if (!tags.includes(t as GuestTag)) tags.push(t as GuestTag);
      } else warnings.push({ line, field: 'tags', message: `Unknown tag "${t}" ignored (allowed: ${GUEST_TAGS.join(', ')}).` });
    }

    const rsvpRaw = get('rsvp').toLowerCase();
    let rsvp: Rsvp = 'yes';
    if (Object.hasOwn(RSVP_WORDS, rsvpRaw)) rsvp = RSVP_WORDS[rsvpRaw];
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
