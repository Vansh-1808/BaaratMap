// Times the app inside Chrome with large guest lists. Needs a build: npm run build && node scripts/benchmark-browser.mjs
// Set PW_CHROME to use an installed Chrome. Writes docs/evidence/browser-benchmark.json.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const PORT = 4183;
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'ignore', detached: true });
const url = `http://localhost:${PORT}/`;
for (let k = 0; k < 50; k++) {
  if (await fetch(url).then((r) => r.ok, () => false)) break;
  await new Promise((r) => setTimeout(r, 200));
}
const csv = (n) => {
  const out = ['name,family,rsvp,tags'];
  for (let i = 0; i < n; i++) out.push(`Guest ${i + 1},Family ${Math.floor(i / 5) + 1},yes,${i % 97 === 0 ? 'wheelchair' : i % 11 === 0 ? 'elder' : ''}`);
  return out.join('\n');
};
const browser = await chromium.launch(process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME } : {});
const results = [];
try {
  for (const n of [100, 500, 1000, 1200, 2000])
    for (const mode of ['table', 'chair']) {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      page.on('dialog', (d) => d.accept());
      await page.goto(url);
      await page.getByRole('button', { name: /Try a sample wedding/i }).click();
      const time = async (fn) => { const t = performance.now(); await fn(); return Math.round(performance.now() - t); };
      const step = (name) => page.getByRole('navigation', { name: 'Planning steps' }).getByRole('button', { name }).click();
      const row = { mode, guests: n };
      await page.locator('input[type=file]').setInputFiles({ name: 'g.csv', mimeType: 'text/csv', buffer: Buffer.from(csv(n)) });
      const replace = page.getByRole('button', { name: 'Replace guest list' });
      await replace.waitFor();
      row.importMs = await time(async () => { await replace.click(); await page.getByRole('dialog').waitFor({ state: 'detached' }); });
      row.searchMs = await time(async () => { await page.getByRole('searchbox').first().fill(`Guest ${n}`); await page.getByText(`Guest ${n}`, { exact: true }).first().waitFor(); });
      await step(/Venue/);
      if (mode === 'chair') await page.getByRole('radio', { name: 'Chairs in rows' }).click();
      const use = page.getByRole('button', { name: 'Use the suggested layout' });
      if (!(await use.isVisible())) await page.locator('summary', { hasText: 'Capacity check' }).click();
      await use.click();
      const all = page.getByRole('button', { name: 'Select all not verified' });
      if (!(await all.isVisible())) await page.locator('summary', { hasText: 'Wheelchair spaces' }).click();
      await all.click();
      await page.getByRole('button', { name: /^Mark \d+ as verified/ }).click();
      await page.getByRole('dialog').getByRole('checkbox').check();
      await page.getByRole('dialog').getByRole('button', { name: 'Mark as verified' }).click();
      await step(/Seating/);
      row.solveAndShowMs = await time(async () => { await page.getByRole('button', { name: /Generate seating plan/ }).click(); await page.locator('.status-row').waitFor({ timeout: 60_000 }); });
      row.solverMs = Number(/in (\d+) ms/.exec(await page.locator('.run-info').textContent())?.[1]);
      row.seated = (await page.locator('.key-metrics .metric').first().locator('dd').textContent())?.replace(/everyone.*|\d+ still.*/, '');
      await step(/Venue/);
      row.mapDrawMs = await time(async () => { await step(/Seating/); await page.locator(mode === 'chair' ? '.fp-chair' : '.fp-table').first().waitFor(); });
      row.findGuestMs = await time(async () => { await page.getByPlaceholder('Find a guest or family').fill(`Guest ${n}`); await page.locator('.hl').first().waitFor(); });
      row.heapMb = await page.evaluate(() => Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1e6));
      results.push(row);
      console.log(row);
      await page.close();
    }
  writeFileSync('docs/evidence/browser-benchmark.json', JSON.stringify({ browser: `Chrome ${browser.version()}`, at: new Date().toISOString(), note: 'One run each, times include Playwright overhead', results }, null, 2));
} finally {
  await browser.close();
  process.kill(-server.pid);
}
