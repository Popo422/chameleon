import { test, expect } from '@playwright/test';
import { peek } from './helpers.js';

// Screenshots of the key screens at phone / tablet / desktop / landscape sizes.
const OUT = process.env.SHOTS_DIR ?? 'test-results/shots';
const sizes = {
  phone: { width: 390, height: 844 },
  small: { width: 360, height: 640 },
  landscape: { width: 844, height: 390 },
  tablet: { width: 820, height: 1180 },
  desktop: { width: 1440, height: 900 },
};

for (const [label, viewport] of Object.entries(sizes)) {
  test(`screens @ ${label}`, async ({ browser }) => {
    for (const scheme of label === 'phone' ? ['dark', 'light'] : ['dark']) {
      const ctx = await browser.newContext({ viewport, colorScheme: scheme, deviceScaleFactor: 1, isMobile: label !== 'desktop', hasTouch: label !== 'desktop' });
      const page = await ctx.newPage();
      page.on('dialog', (d) => d.accept());
      const shot = (name) => page.screenshot({ path: `${OUT}/${label}-${scheme}-${name}.png`, fullPage: true });

      await page.goto('/');
      await shot('home');
      await page.goto('/local');
      await page.evaluate(() => localStorage.removeItem('chameleon.local'));
      await page.reload();
      await shot('local-setup');
      await page.getByRole('button', { name: /Deal the cards/ }).click();
      await shot('local-pass');
      // Capture the card while held
      const card = page.locator('.peek');
      const box = await card.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await expect(page.locator('.peek-face')).toBeVisible();
      await shot('local-peek');
      await page.mouse.up();
      for (let i = 0; i < 4; i++) {
        await peek(page);
        await page.locator('.action-bar button').click();
      }
      await shot('local-clues');
      await page.getByRole('button', { name: /vote/i }).first().click();
      await page.locator('.vote-option').first().click();
      await shot('local-after-vote');
      if (await page.locator('.cell--button').count()) {
        await page.locator('.cell--button').first().click();
        await shot('local-guess');
        await page.getByRole('button', { name: /Lock in/ }).click();
      }
      await shot('local-results');

      await page.goto('/online');
      await shot('online-home');
      await ctx.close();
    }
  });
}

for (const label of ['phone', 'desktop']) {
  test(`online screens @ ${label}`, async ({ browser }) => {
    const viewport = sizes[label];
    const opts = { viewport, deviceScaleFactor: 1, isMobile: label !== 'desktop', hasTouch: label !== 'desktop' };
    const ctxs = await Promise.all([0, 1, 2].map(() => browser.newContext(opts)));
    const pages = await Promise.all(ctxs.map((c) => c.newPage()));
    const [host] = pages;
    pages.forEach((p) => p.on('dialog', (d) => d.accept()));
    const shot = (page, name) => page.screenshot({ path: `${OUT}/${label}-online-${name}.png`, fullPage: true });

    await host.goto('/online');
    await host.getByLabel('Your name').fill('Alice');
    await host.getByRole('button', { name: /Create a room/ }).click();
    await expect(host).toHaveURL(/\/room\/[A-Z]{4}$/);
    const code = host.url().split('/').pop();
    for (const [i, n] of [[1, 'Bob'], [2, 'Carolina Longname-Ok']]) {
      await pages[i].goto(`/room/${code}`);
      await pages[i].getByLabel('Your name').fill(n);
      await pages[i].getByRole('button', { name: /Join game/ }).click();
    }
    await expect(host.locator('.player-row')).toHaveCount(3);
    await shot(host, 'lobby-host');
    await shot(pages[1], 'lobby-guest');
    await host.getByRole('button', { name: /Deal the cards/ }).click();
    await expect(host.locator('.board .cell')).toHaveCount(16);
    await shot(pages[1], 'clues');

    const cards = [];
    for (const p of pages) cards.push(await peek(p));
    const chamIdx = cards.findIndex((t) => /Chameleon/.test(t));
    await host.getByRole('button', { name: /vote/i }).first().click();
    await expect(pages[1].locator('.vote-option').first()).toBeVisible();
    const names = ['Alice', 'Bob', 'Carolina Longname-Ok'];
    const nonCham = pages.findIndex((_, i) => i !== chamIdx);
    await pages[nonCham].locator('.vote-option', { hasText: names[chamIdx] }).click();
    await shot(pages[nonCham], 'voting');
    for (let i = 0; i < 3; i++) {
      if (i === nonCham) continue;
      const target = i === chamIdx ? names[nonCham] : names[chamIdx];
      await pages[i].locator('.vote-option', { hasText: target }).click();
    }
    await expect(pages[chamIdx].getByText('They found you!')).toBeVisible();
    await pages[chamIdx].locator('.cell--button').nth(5).click();
    await shot(pages[chamIdx], 'guess-chameleon');
    await shot(pages[nonCham], 'guess-waiting');
    await pages[chamIdx].getByRole('button', { name: /Lock in/ }).click();
    await expect(host.getByRole('button', { name: /Next round/ })).toBeVisible();
    await shot(host, 'results');
    await Promise.all(ctxs.map((c) => c.close()));
  });
}
