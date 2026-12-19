import { test, expect } from '@playwright/test';
import { approveSampleRules, generate, goStep, publishLatest, startSample } from './helpers';

test('T01/T26/B03/B06 sample → rules → validate → publish → guest QR → emergency → republish', async ({ page, context }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await startSample(page);
  await approveSampleRules(page);
  await expect(page.locator('aside .rule-list li')).toHaveCount(5); // 5 drafts → 5 rules: 2 near-stage + apart + together + warm (\"Dadi\"=Saraswati duplicates the door rule, so it is added once)
  await generate(page);
  await expect(page.locator('.status-row')).toContainText('Complete & valid');
  await expect(page.locator('.key-metrics .metric', { hasText: 'Seated' })).toContainText('428/428');
  await expect(page.locator('.key-metrics .metric', { hasText: 'Wheelchair access' })).toContainText('5/5');
  await expect(page.locator('.run-info')).toContainText('this browser');

  await publishLatest(page);
  await page.getByRole('button', { name: 'Create guest links' }).click();
  await expect(page.locator('.qr-card img').first()).toBeVisible();
  const link = await page.locator('.qr-card a').first().getAttribute('href');
  expect(link).toMatch(/#\/invite\/[A-Za-z0-9_-]{43}$/);

  const guest = await context.newPage();
  await guest.setViewportSize({ width: 390, height: 844 });
  await guest.goto(link!);
  await expect(guest.locator('.table-name').first()).toBeVisible();
  await expect(guest.getByText(/published seating version 1/)).toBeVisible();
  const before = await guest.locator('.guest-tables').innerText();
  // no sensitive tags or other households leak
  expect(await guest.locator('body').innerText()).not.toMatch(/wheelchair user|elder|vip/i);

  // Draft change must NOT leak: RSVP edit + re-solve creates draft v2; guest still sees v1
  await goStep(page, /Guests/);
  await page.getByLabel(/^RSVP for /).first().selectOption('no');
  await generate(page);
  await guest.reload();
  await expect(guest.getByText(/published seating version 1/)).toBeVisible();

  // Re-publish v2 (from the RSVP change) to get a clean baseline for the emergency
  await publishLatest(page);

  // Wedding day: heater failure + late family
  await goStep(page, /Wedding day/);
  await page.getByRole('button', { name: /Heater failed/ }).click();
  await page.getByLabel('Heater that failed').selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Add change' }).click();
  await page.getByRole('button', { name: /Late guests/ }).click();
  await page.getByPlaceholder('e.g. Joshi family (late)').fill('Joshi family (late)');
  await page.getByPlaceholder('Anil Joshi, Meera Joshi').fill('Anil Joshi, Meera Joshi, Tara Joshi');
  await page.getByRole('button', { name: 'Add change' }).click();
  await expect(page.locator('.chips li')).toHaveCount(2);
  await page.getByRole('button', { name: 'Preview repair options' }).click();
  await expect(page.locator('.option')).toHaveCount(2);
  await expect(page.getByText(/re-solving from scratch would move/)).toBeVisible();
  await expect(page.locator('#staff-list')).toContainText('Anil Joshi');
  await page.getByRole('button', { name: 'Approve as draft' }).click();
  const pubBtn = page.getByRole('button', { name: /^Publish version \d+$/ });
  await expect(pubBtn).toBeVisible();
  await pubBtn.click();
  await expect(page.locator('.tag-live')).toHaveText('Live v3');
  await expect(page.locator('.impact')).toHaveCount(0);
  await guest.reload();
  await expect(guest.getByText(/published seating version 3/)).toBeVisible();
  expect(before.length).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});
