import { test, expect } from '@playwright/test';
import { generate, goStep, startSample } from './helpers';

for (const w of [390, 1024, 1440]) {
  test(`T28 no horizontal page overflow at ${w}px (welcome, venue, seating)`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: 900 });
    await page.goto('/');
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(await overflow()).toBeLessThanOrEqual(1);
    await page.getByRole('button', { name: /Try a sample wedding/i }).click();
    await goStep(page, /Venue/);
    expect(await overflow()).toBeLessThanOrEqual(1);
    await generate(page);
    expect(await overflow()).toBeLessThanOrEqual(1);
    await page.screenshot({ path: `docs/evidence/ui-seating-${w}.png` });
  });
}

test('T28 keyboard-only: start sample, select and move a table with arrow keys', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: /Try a sample wedding/i })).toBeVisible(); // keys pressed before the app renders go nowhere
  await page.keyboard.press('Tab'); // skip link
  await page.keyboard.press('Tab'); // brand
  let found = false;
  for (let k = 0; k < 10 && !found; k++) {
    await page.keyboard.press('Tab');
    found = /try a sample wedding/i.test(await page.evaluate(() => document.activeElement?.textContent ?? ''));
  }
  expect(found).toBe(true);
  await page.keyboard.press('Enter');
  await goStep(page, /Venue/);
  const t1 = page.locator('g.fp-table').first();
  await t1.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.inspector h2').first()).toHaveText('Table 1');
  const before = await t1.getAttribute('transform');
  await page.keyboard.press('ArrowRight');
  await expect(t1).not.toHaveAttribute('transform', before!);
});

test('T28 every button and form control has an accessible name', async ({ page }) => {
  await startSample(page);
  for (const step of [/Guests/, /Venue/, /Rules/, /Seating/, /Publish/]) {
    await goStep(page, step);
    const unnamed = await page.evaluate(() => {
      const bad: string[] = [];
      for (const el of Array.from(document.querySelectorAll('button, select, input:not([type=hidden]), textarea'))) {
        const e = el as HTMLElement;
        if (e.closest('[hidden]') || e.offsetParent === null) continue;
        const name = e.getAttribute('aria-label') || e.textContent?.trim() || (e.id && document.querySelector(`label[for="${e.id}"]`)?.textContent) || e.closest('label')?.textContent?.trim() || e.getAttribute('placeholder') || e.getAttribute('title');
        if (!name) bad.push(e.outerHTML.slice(0, 80));
      }
      return bad;
    });
    expect(unnamed, `unnamed controls on ${step}`).toEqual([]);
  }
});
