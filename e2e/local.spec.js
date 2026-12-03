import { test, expect } from '@playwright/test';
import { peek, isChameleonCard } from './helpers.js';

test('pass & play: deal, pass around, vote, guess, score, survive refresh', async ({ page }) => {
  page.on('dialog', (d) => d.accept());
  await page.goto('/');
  await page.getByRole('button', { name: /Pass & Play/ }).click();

  // 3 named players.
  await page.getByRole('button', { name: /Remove Player 4/ }).click();
  const names = ['Ana', 'Ben', 'Cy'];
  for (let i = 0; i < 3; i++) await page.getByLabel(`Player ${i + 1} name`).fill(names[i]);
  await page.getByRole('button', { name: /Deal the cards/ }).click();

  // Pass the phone: can't continue until you've peeked.
  const cards = {};
  for (let i = 0; i < 3; i++) {
    const name = (await page.locator('.pass-name').innerText()).trim().split('\n').pop().trim();
    const next = page.locator('.action-bar button');
    await expect(next).toBeDisabled();
    cards[name] = await peek(page);
    await expect(next).toBeEnabled();
    if (i === 1) {
      await page.reload(); // accidental refresh mid-pass keeps the game
      await expect(page.locator('.pass-name')).toContainText(name);
      cards[name] = await peek(page);
    }
    await next.click();
  }
  const cham = Object.keys(cards).find((n) => isChameleonCard(cards[n]));
  expect(cham).toBeTruthy();
  const secretLine = Object.values(cards).find((c) => !isChameleonCard(c));
  const secretWord = secretLine.split('\n').map((s) => s.trim()).filter(Boolean)[1];

  // Clues → vote → accuse the chameleon → wrong guess → everyone else scores.
  await expect(page.locator('.board .cell')).toHaveCount(16);
  await page.getByRole('button', { name: /vote/i }).first().click();
  await page.locator('.vote-option', { hasText: cham }).click();
  await expect(page.getByText(`${cham} was the Chameleon`)).toBeVisible();
  await page.locator('.cell--button').filter({ hasNotText: new RegExp(`^${secretWord}$`) }).first().click();
  await page.getByRole('button', { name: /Lock in/ }).click();
  await expect(page.getByRole('heading', { name: 'Chameleon caught' })).toBeVisible();
  for (const n of names.filter((n) => n !== cham)) {
    await expect(page.locator('.scoreboard .player-row', { hasText: n })).toContainText('2');
  }

  await page.getByRole('button', { name: /Next round/ }).click();
  await expect(page.getByText(/Card 1 of 3/)).toBeVisible();
});
