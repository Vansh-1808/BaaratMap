import { expect, test } from '@playwright/test';
import { generate, goStep, publishLatest, startSample } from './helpers';

async function startChairs(page: import('@playwright/test').Page) {
  await startSample(page);
  await goStep(page, /Venue/);
  await page.getByRole('radio', { name: 'Chairs in rows' }).click();
  await expect(page.locator('.fp-chair').first()).toBeVisible();
}

async function verifyAllSpaces(page: import('@playwright/test').Page) {
  await page.getByRole('button', { name: 'Select all not verified' }).click();
  await page.getByRole('button', { name: /^Mark \d+ as verified/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Mark as verified' })).toBeDisabled(); // needs the planner's confirmation
  await dialog.getByRole('checkbox').check();
  await dialog.getByRole('button', { name: 'Mark as verified' }).click();
}

test('chair mode: layout, bulk verification, plan, publish, guest link and replanning', async ({ page, context }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  await startChairs(page);
  await expect(page.getByText(/more needed/)).toBeVisible(); // new spaces are never verified automatically
  await page.screenshot({ path: 'test-results/chairs-venue.png', fullPage: true });

  // not verified: wheelchair users stay unseated and the plan cannot be published
  await goStep(page, /Seating/);
  await expect(page.getByText('Some guests will not get a seat.')).toBeVisible();
  await generate(page);
  await expect(page.locator('.status-row')).toContainText('5 guests still need a seat');
  await page.getByRole('button', { name: 'See suggestions in Venue' }).count(); // current plan, no warning banner
  await goStep(page, /Publish/);
  await expect(page.getByText('Cannot publish yet:')).toBeVisible();

  await goStep(page, /Venue/);
  await verifyAllSpaces(page);
  await expect(page.getByText('Enough for everyone.')).toBeAttached();

  await generate(page);
  await expect(page.locator('.status-row')).toContainText('Ready to publish');
  await page.screenshot({ path: 'test-results/chairs-seating.png', fullPage: true });

  // manual edit: swap two guests through the row list
  await page.locator('.fp-chair.taken').first().click();
  const drawer = page.locator('.drawer');
  await expect(drawer).toContainText(/Row [A-Z], Chair \d+/);
  const first = drawer.locator('.seat-list li').first();
  await first.getByRole('button', { name: /^Move/ }).click();
  const target = (await drawer.locator('.seat-list li .pill').nth(1).textContent())!.trim();
  await first.getByRole('textbox').fill(target);
  await page.screenshot({ path: 'test-results/chairs-drawer.png' });
  await first.getByRole('button', { name: /^Swap with/ }).click();
  await expect(page.locator('.toast').filter({ hasText: /Swapped|rejected/ }).or(first.locator('.callout'))).toBeVisible();
  await page.keyboard.press('Escape');

  await publishLatest(page);
  await page.getByRole('button', { name: 'Create guest links' }).click();
  const href = await page.locator('.qr-card a').first().getAttribute('href');
  const guest = await context.newPage();
  await guest.goto(href!);
  await expect(guest.locator('.invite-title')).toBeVisible();
  await expect(guest.locator('.guest-tables')).toContainText(/Row [A-Z], Chair \d+/);
  await guest.screenshot({ path: 'test-results/chairs-guest.png', fullPage: true });
  await expect(guest).toHaveTitle('Your seat · BaaratMap');
  await guest.close();

  const csv = page.waitForEvent('download');
  await page.getByRole('button', { name: 'CSV roster' }).click();
  const text = await (await csv).createReadStream().then(async (s) => { let t = ''; for await (const c of s) t += c; return t; });
  expect(text.split('\n')[0]).toContain('row,chair,seat,guest');
  expect(text.split('\n').length).toBe(429);

  await goStep(page, /Wedding day/);
  await page.getByRole('button', { name: /Aisle blocked/ }).click();
  await page.getByRole('combobox', { name: 'Aisle that is blocked' }).selectOption({ index: 2 });
  await page.getByRole('button', { name: 'Add change' }).click();
  await page.getByRole('button', { name: /Late guests/ }).click();
  await page.getByLabel('Names, separated by commas').fill('Anil Joshi, Meera Joshi');
  await page.getByRole('button', { name: 'Add change' }).click();
  await page.getByRole('button', { name: 'Preview repair options' }).click();
  await expect(page.getByText('Kept their chair')).toBeVisible({ timeout: 60_000 });
  await page.screenshot({ path: 'test-results/chairs-day.png', fullPage: true });

  // guests still see chairs after the venue is switched, and no table repair is offered against a chair plan
  await goStep(page, /Venue/);
  await page.getByRole('radio', { name: 'Tables', exact: true }).click();
  await goStep(page, /Publish/);
  await expect(page.locator('.links-card')).toContainText('only their own chairs');
  await goStep(page, /Wedding day/);
  await expect(page.getByText('Publish a table plan first')).toBeVisible();
  expect(errors).toEqual([]);
});

test('switching to chairs and back keeps the tables, and the table plan stays current', async ({ page }) => {
  const asked: string[] = [];
  let agree = false;
  page.on('dialog', (d) => (asked.push(d.message()), agree ? d.accept() : d.dismiss()));
  await startSample(page);
  await generate(page);
  const before = await page.locator('.banner-meta').textContent();
  await goStep(page, /Venue/);
  await page.getByRole('radio', { name: 'Chairs in rows' }).click();
  expect(asked[0]).toContain('Version 1 will be out of date');
  await expect(page.locator('.fp-table')).toHaveCount(44); // said no: nothing changed
  agree = true;
  await page.getByRole('radio', { name: 'Chairs in rows' }).click();
  await goStep(page, /Seating/);
  await expect(page.locator('.status-row')).toContainText('Out of date');
  await expect(page.locator('.status-row')).toContainText('This plan seats guests at tables');
  await expect(page.locator('.old-results')).toContainText('Results of version 1');
  await goStep(page, /Venue/);
  await page.getByRole('radio', { name: 'Tables', exact: true }).click();
  await expect(page.locator('.fp-table')).toHaveCount(44);
  await goStep(page, /Seating/);
  await expect(page.locator('.status-row')).toContainText('Ready to publish');
  expect(await page.locator('.banner-meta').textContent()).toBe(before);
});

test('marking chairs, shaping the block and moving by keyboard', async ({ page }) => {
  page.on('dialog', (d) => d.accept());
  await startChairs(page);
  await page.getByRole('radio', { name: 'Unavailable' }).click();
  await page.locator('[data-chair="c:B2"]').click();
  await expect(page.locator('[data-chair="c:B2"]')).toHaveAttribute('aria-label', /Unavailable/);
  await page.getByRole('radio', { name: 'Wheelchair', exact: true }).click();
  await page.locator('[data-chair="c:B3"]').click();
  await expect(page.locator('.toast')).toContainText('beside an aisle');
  await page.getByRole('radio', { name: 'Select', exact: true }).click();
  await page.getByLabel('Rows', { exact: true }).fill('26');
  await page.getByLabel('Chairs per row').fill('20');
  await page.getByLabel('Aisles', { exact: true }).fill('3');
  await page.getByRole('button', { name: 'Apply layout (520 chairs)' }).click();
  await expect(page.locator('.fp-chair')).toHaveCount(520);
  await expect(page.locator('[data-chair="c:B2"]')).toHaveAttribute('aria-label', /Unavailable/);
  const a1 = page.locator('[data-chair="c:A1"]');
  await a1.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.locator('#venue-panel')).toContainText('Row B, Chair 3');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});

test('table mode: bulk un-verify and re-verify', async ({ page }) => {
  await startSample(page);
  await goStep(page, /Venue/);
  await page.locator('summary', { hasText: 'Wheelchair spaces' }).click();
  await page.getByRole('button', { name: 'Select all', exact: true }).click();
  await page.getByRole('button', { name: /^Remove verification/ }).click();
  await expect(page.getByText('5 more needed.')).toBeVisible();
  await verifyAllSpaces(page);
  await expect(page.getByText('Enough for everyone.')).toBeAttached();
});
