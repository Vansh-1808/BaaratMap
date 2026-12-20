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

test('phone: one finger scrolls the map, chairs are big enough to tap, and nothing overflows', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  page.on('dialog', (d) => d.accept());
  await startSample(page);
  await goStep(page, /Venue/);
  await page.getByRole('radio', { name: 'Chairs in rows' }).click();
  const chair = page.locator('.fp-chair').nth(2);
  await chair.scrollIntoViewIfNeeded();
  expect((await chair.boundingBox())!.width).toBeGreaterThanOrEqual(22);
  const map = page.locator('.fp-scroll');
  const box = (await map.boundingBox())!;
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Input.synthesizeScrollGesture', { x: box.x + box.width / 2, y: Math.max(box.y, 0) + 200, xDistance: -150, yDistance: -150, gestureSourceType: 'touch' });
  expect(await map.evaluate((e) => e.scrollLeft + e.scrollTop)).toBeGreaterThan(50);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  await ctx.close();
});
