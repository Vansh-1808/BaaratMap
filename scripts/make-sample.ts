// Generates a realistic 400-guest winter wedding list -> public/sample-guests.csv
// Run: npx tsx scripts/make-sample.ts
import { writeFileSync, mkdirSync } from 'node:fs';

let s = 7;
const rand = () => {
  s = (s * 1103515245 + 12345) % 2147483648;
  return s / 2147483648;
};
const pick = <T,>(arr: T[]) => arr[Math.floor(rand() * arr.length)];

const male = ['Mahesh', 'Rajesh', 'Ganesh', 'Prakash', 'Vinod', 'Anil', 'Sunil', 'Deepak', 'Arjun', 'Rohan', 'Karthik', 'Vikram', 'Aditya', 'Nikhil', 'Rahul', 'Varun', 'Siddharth', 'Harish', 'Gopal', 'Venkatesh', 'Srinivas', 'Ashok', 'Manoj', 'Kiran', 'Pranav', 'Akash', 'Yash', 'Dev'];
const female = ['Lakshmi', 'Sunita', 'Geeta', 'Kavita', 'Anita', 'Meena', 'Rekha', 'Priya', 'Ananya', 'Divya', 'Sneha', 'Pooja', 'Shreya', 'Kavya', 'Nandini', 'Radha', 'Saraswati', 'Kamala', 'Padma', 'Usha', 'Asha', 'Neha', 'Riya', 'Isha', 'Aditi', 'Swathi', 'Bhavana', 'Shalini', 'Vidya', 'Jaya'];
const kids = ['Aarav', 'Vihaan', 'Ishaan', 'Anika', 'Diya', 'Myra', 'Kabir', 'Saanvi', 'Advik', 'Tara', 'Reyansh', 'Aadhya'];

const groomSurnames = ['Kulkarni', 'Kamath', 'Shenoy', 'Prabhu', 'Bhat', 'Nayak', 'Rao', 'Hegde', 'Mallya', 'Kini', 'Baliga', 'Acharya'];
const brideSurnames = ['Iyer', 'Iyengar', 'Menon', 'Nair', 'Reddy', 'Sharma', 'Gupta', 'Jain', 'Agarwal', 'Krishnan', 'Subramanian', 'Pillai'];

type Row = { name: string; family: string; side: string; tags: string[]; rsvp: string };
const rows: Row[] = [];
const used = new Set<string>();
const uniq = (first: string, last: string) => {
  let n = `${first} ${last}`;
  let k = 2;
  while (used.has(n)) n = `${first} ${last} ${k++}`;
  used.add(n);
  return n;
};

// --- headline characters for the demo ---
const add = (name: string, family: string, side: string, tags: string[] = [], rsvp = 'yes') => {
  used.add(name);
  rows.push({ name, family, side, tags, rsvp });
};
// Groom's grandparents and the big Kapoor clan (bigger than one table)
add('Kamala Kapoor', 'Kapoor (Groom family)', 'groom', ['elder', 'wheelchair', 'vip']);
add('Gopal Kapoor', 'Kapoor (Groom family)', 'groom', ['elder', 'vip']);
add('Venkatesh Kapoor', 'Kapoor (Groom family)', 'groom', ['vip']);
add('Lakshmi Kapoor', 'Kapoor (Groom family)', 'groom', ['vip']);
for (let i = 0; i < 10; i++) add(uniq(pick(i % 2 ? female : male), 'Kapoor'), 'Kapoor (Groom family)', 'groom', i === 3 ? ['elder'] : []);
add('Aarav Kapoor', 'Kapoor (Groom family)', 'groom', ['kid']);
add('Diya Kapoor', 'Kapoor (Groom family)', 'groom', ['kid']);
// Bride's grandparents
add('Saraswati Iyer', 'Iyer (Bride family)', 'bride', ['elder', 'vip']);
add('Krishnan Iyer', 'Iyer (Bride family)', 'bride', ['elder', 'wheelchair', 'vip']);
add('Srinivas Iyer', 'Iyer (Bride family)', 'bride', ['vip']);
add('Padma Iyer', 'Iyer (Bride family)', 'bride', ['vip']);
for (let i = 0; i < 8; i++) add(uniq(pick(i % 2 ? female : male), 'Iyer'), 'Iyer (Bride family)', 'bride', []);
// The two uncles who must NOT share a table (brothers from the same family!)
add('Ramesh Kamath', 'Kamath', 'groom', ['elder']);
add('Suresh Kamath', 'Kamath', 'groom', ['elder']);
add('Rekha Kamath', 'Kamath', 'groom', []);
add('Usha Kamath', 'Kamath', 'groom', []);
add('Rohan Kamath', 'Kamath', 'groom', []);

// --- families ---
let target = 400;
while (rows.filter((r) => r.rsvp !== 'no').length < target) {
  const groom = rand() < 0.5;
  const last = pick(groom ? groomSurnames : brideSurnames);
  const city = pick(['Mangaluru', 'Udupi', 'Chennai', 'Bengaluru', 'Mumbai', 'Delhi', 'Pune', 'Kochi', 'Hyderabad']);
  const family = `${last} (${city})`;
  const size = pick([2, 2, 3, 3, 4, 4, 4, 5, 5, 6, 7, 8]);
  const familyRsvp = rand() < 0.06 ? 'maybe' : 'yes';
  for (let k = 0; k < size; k++) {
    const isKid = k >= 2 && rand() < 0.35;
    const first = isKid ? pick(kids) : pick(k % 2 ? female : male);
    const tags: string[] = [];
    if (isKid) tags.push('kid');
    else if (k < 2 && rand() < 0.22) {
      tags.push('elder');
      if (rand() < 0.08) tags.push('wheelchair');
    }
    rows.push({ name: uniq(first, last), family, side: groom ? 'groom' : 'bride', tags, rsvp: familyRsvp });
  }
}
// friends groups
for (const [label, side, size] of [
  ['College friends (groom)', 'groom', 12],
  ['Office friends (bride)', 'bride', 9],
  ['School friends (bride)', 'bride', 7],
] as const) {
  for (let k = 0; k < size; k++) rows.push({ name: uniq(pick(k % 2 ? female : male), pick(['Verma', 'Das', 'Joshi', 'Patel', 'Singh', 'Khan', 'Fernandes', 'Mehta'])), family: label, side, tags: [], rsvp: 'yes' });
}
// a few declines
for (let k = 0; k < 6; k++) rows.push({ name: uniq(pick(male), pick(brideSurnames)), family: 'Declined', side: 'bride', tags: [], rsvp: 'no' });

const csv = ['name,family,side,tags,rsvp', ...rows.map((r) => [r.name, r.family, r.side, r.tags.join(';'), r.rsvp].map((x) => (/[",]/.test(x) ? `"${x}"` : x)).join(','))].join('\n');
mkdirSync('public', { recursive: true });
writeFileSync('public/sample-guests.csv', csv + '\n');
console.log(`rows=${rows.length} attending(yes/maybe)=${rows.filter((r) => r.rsvp !== 'no').length}`);
