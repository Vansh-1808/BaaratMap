import { expect, type Page } from '@playwright/test';

export async function startSample(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: '✨ Try a sample wedding' }).click();
  await expect(page.getByRole('heading', { name: '1 · Guests' })).toBeVisible();
}

export async function goStep(page: Page, name: RegExp) {
  await page.getByRole('navigation', { name: 'Planning steps' }).getByRole('button', { name }).click();
}

export async function approveSampleRules(page: Page) {
  await goStep(page, /Rules/);
  await page.getByRole('button', { name: 'Read wishes' }).click();
  const dadi = page.getByRole('combobox', { name: 'Choose guest for Dadi' });
  await dadi.click();
  await dadi.fill('Saraswati Iyer');
  await page.locator('.picker-list button').first().click();
  for (let k = 0; k < 6; k++) {
    const b = page.getByRole('button', { name: 'Approve rule' });
    if ((await b.count()) === 0) break;
    await b.first().click();
  }
}

export async function generate(page: Page) {
  await goStep(page, /Seating/);
  await page.getByRole('button', { name: /Generate seating plan|Re-generate plan/ }).click();
  await expect(page.locator('.status-row')).toBeVisible();
}

export async function publishLatest(page: Page) {
  await goStep(page, /Publish/);
  await page.getByRole('button', { name: /^Publish version \d+$/ }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Publish' }).click();
  await expect(page.locator('.pill.ok', { hasText: /Live: v\d+/ })).toBeVisible();
}
