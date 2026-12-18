import { importGuestsCsv } from '../../shared/csv';
import { generateHall, generateVenue } from '../../shared/venue';
import { DEFAULT_SETTINGS, type SolveInput } from '../../shared/types';

/** The fictional sample wedding: 434 synthetic guests (428 attending), 44 tables, 6 heaters, one gate. */
export async function sampleEventArgs(): Promise<{ id: string; title: string; venueName: string; date: string; time: string; timezone: string; input: SolveInput; synthetic: true }> {
  const res = await fetch(`${import.meta.env.BASE_URL}sample-guests.csv`, { cache: 'no-store' });
  if (!res.ok) throw new Error('Could not load the sample guest list.');
  const { guests } = importGuestsCsv(await res.text());
  const tables = generateHall(44, 10, 6, { verifiedAccess: true }); // fictional venue manager has "verified" the aisle tables
  const venue = generateVenue(tables, { heaters: 6 });
  return {
    id: `sample_${Date.now().toString(36)}`,
    title: 'Sample winter wedding (fictional)',
    venueName: 'Sample Lawns (fictional venue)',
    date: '2026-12-27',
    time: '19:00',
    timezone: 'Asia/Kolkata',
    input: { guests, tables, venue, constraints: [], settings: { ...DEFAULT_SETTINGS } },
    synthetic: true,
  };
}

export const SAMPLE_WISHES = [
  'Dadi ko heater ke paas bithao, aur Ramesh uncle aur Suresh uncle ko alag tables pe bithana.',
  'Kamala Kapoor and Gopal Kapoor near the stage',
  'Keep Saraswati Iyer away from the door',
  'Seat Rohan Kamath with Aarav Kapoor if possible',
].join('\n');

export function emptyEventArgs(title: string): { id: string; title: string; venueName: string; date: string; time: string; timezone: string; input: SolveInput } {
  const tables = generateHall(20, 10, 5, { verifiedAccess: false });
  return {
    id: `event_${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`,
    title: title || 'New wedding',
    venueName: '',
    date: '',
    time: '',
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata',
    input: { guests: [], tables, venue: generateVenue(tables, { heaters: 4 }), constraints: [], settings: { ...DEFAULT_SETTINGS } },
  };
}
