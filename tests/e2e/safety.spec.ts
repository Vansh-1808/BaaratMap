import { test, expect } from '@playwright/test';
import { generate, goStep, publishLatest, startSample } from './helpers';

test('T19 edit after solve → plan marked out of date and publication blocked', async ({ page }) => {
  await startSample(page);
  await generate(page);
  await goStep(page, /Guests/);
  await page.getByLabel(/^RSVP for /).nth(3).selectOption('no');
  await goStep(page, /Seating/);
  await expect(page.getByText('This plan is out of date.')).toBeVisible();
  await goStep(page, /Publish/);
  await expect(page.getByText('Cannot publish yet:')).toBeVisible();
  await expect(page.getByText(/out of date/).first()).toBeVisible();
  await expect(page.getByRole('button', { name: /^Publish version \d+$/ })).toBeDisabled();
});

test('C02/T20 manual move of a wheelchair user to an inaccessible table is rejected by the validator', async ({ page }) => {
  await startSample(page);
  await generate(page);
  // T1 is an aisle (accessible) table in the sample; find a wheelchair user there or at T6
  for (const t of ['T1', 'T6', 'T7', 'T12', 'T13', 'T18']) {
    await page.locator('g.fp-table', { has: page.locator('text.fp-name', { hasText: new RegExp(`^${t}$`) }) }).click();
    const wheel = page.locator('.seat-list li', { hasText: 'wheelchair' });
    if ((await wheel.count()) > 0) {
      await wheel.first().getByRole('button', { name: /^Move / }).click();
      const opt = await wheel.first().locator('select option', { hasText: /^Table 3 —/ }).getAttribute('value');
      await wheel.first().locator('select').selectOption(opt!);
      await wheel.first().getByRole('button', { name: 'Confirm move' }).click();
      await expect(page.getByText('Move rejected by the validator:')).toBeVisible();
      await expect(page.locator('.callout.bad')).toContainText(/wheelchair/);
      return;
    }
  }
  throw new Error('no wheelchair user found at accessible tables');
});

test('T20 valid manual move creates a new draft version; rollback creates another', async ({ page }) => {
  await startSample(page);
  await generate(page);
  await page.locator('g.fp-table', { has: page.locator('text.fp-name', { hasText: /^T11$/ }) }).click();
  const row = page.locator('.seat-list li').first();
  await row.getByRole('button', { name: /^Move / }).click();
  const freeOpt = await row.locator('select option', { hasText: /\d+ free/ }).first().getAttribute('value');
  await row.locator('select').selectOption(freeOpt!);
  await row.getByRole('button', { name: 'Confirm move' }).click();
  await expect(page.locator('.toast').filter({ hasText: /Moved .* Draft version 2/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await goStep(page, /Publish/);
  await expect(page.locator('table.grid tbody tr')).toHaveCount(2);
  page.once('dialog', (d) => d.accept());
  await page.locator('table.grid tbody tr', { hasText: 'solve' }).getByRole('button', { name: 'Roll back' }).click();
  await expect(page.locator('table.grid tbody tr')).toHaveCount(3);
  await expect(page.locator('table.grid tbody tr').first()).toContainText('rollback');
});

test('B04 conflict card: unverified access → preview fix → requires on-site confirmation → applies verified plan', async ({ page }) => {
  await startSample(page);
  await goStep(page, /Venue/);
  // un-verify all aisle tables via the inspector for T1 and T6 ... faster: use rebuild layout (new tables start unverified)
  await page.getByText('Rebuild layout').click();
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Rebuild' }).click();
  await generate(page);
  await expect(page.locator('.status-row')).toContainText('Valid but incomplete');
  const card = page.locator('.conflict', { hasText: 'Wheelchair users without accessible seating' });
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: /Preview: Mark .* verified accessible/ }).click();
  await page.getByRole('button', { name: 'Simulate this fix' }).click();
  const apply = page.getByRole('button', { name: 'Apply fix (new draft)' });
  await expect(apply).toBeDisabled();
  await page.getByLabel('I confirm the on-site check was done.').check();
  await apply.click();
  await expect(page.locator('.status-row')).toContainText('Complete & valid');
});

test('T25 invalid / malformed invitation tokens are refused without detail', async ({ page }) => {
  await page.goto(`/#/invite/${'A'.repeat(43)}`);
  await expect(page.getByText('This invitation link is not valid.')).toBeVisible();
  await page.goto('/#/invite/abc');
  await expect(page.getByText('This invitation link is not valid.')).toBeVisible();
});

test('T17 malformed CSV import shows row-numbered problems before anything changes', async ({ page }) => {
  await startSample(page);
  const csv = 'id,name,family,side,tags,rsvp\na1,Asha,F,bride,elder,yes\na2,,F,bride,,yes\na1,Dup,F,bride,,yes\na3,=HYPERLINK("x"),F,martian,ghost,perhaps\n';
  await page.locator('input[type=file]').setInputFiles({ name: 'bad.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  const dlg = page.getByRole('dialog', { name: 'Import preview' });
  await expect(dlg).toContainText('2 of 4 rows can be imported');
  await expect(dlg).toContainText('Line 3 (name)');
  await expect(dlg).toContainText('Line 4 (id)');
  await expect(dlg).toContainText('Line 5 (rsvp)');
  await dlg.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('.kpis')).toContainText('396 yes');
});

test('A05 repeated clicks do not start overlapping solves', async ({ page }) => {
  await startSample(page);
  await goStep(page, /Seating/);
  const btn = page.getByRole('button', { name: /Generate seating plan/ });
  await btn.click();
  await btn.click({ force: true }).catch(() => {});
  await expect(page.locator('.status-row')).toBeVisible();
  await goStep(page, /Publish/);
  await expect(page.locator('table.grid tbody tr')).toHaveCount(1);
});

test('own wedding: warns that it is not saved, and keeps it after the planner agrees', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Plan Your Wedding/i }).click();
  await page.getByLabel('What shall we call your wedding?').fill('Sharma wedding');
  await page.getByRole('button', { name: /^Start planning\s*$/ }).click();
  await expect(page.getByText('This wedding is not saved.')).toBeVisible();
  await page.getByRole('button', { name: 'Keep it in this browser' }).click();
  await expect(page.getByText('This wedding is not saved.')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('#your-weddings')).toContainText('Sharma wedding');
});

test('CSV import: "Guest Name" with semicolons works, and an Excel file is refused', async ({ page }) => {
  await startSample(page);
  const file = page.locator('input[type=file]');
  await file.setInputFiles({ name: 'guests.csv', mimeType: 'text/csv', buffer: Buffer.from('Guest Name;Family;RSVP\nAsha Rao;Rao;Yes\nVikram Rao;Rao;Declined\n') });
  await expect(page.getByRole('dialog')).toContainText('2 of 2 rows can be imported (1 attending)');
  await page.keyboard.press('Escape');
  await file.setInputFiles({ name: 'guests.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from('PK\u0003\u0004 not a csv') });
  await expect(page.getByRole('dialog')).toContainText('This is not a CSV file');
  await expect(page.getByRole('button', { name: 'Replace guest list' })).toBeDisabled();
});
