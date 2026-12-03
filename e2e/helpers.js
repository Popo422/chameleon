import { expect } from '@playwright/test';

/** Press and hold the chameleon card, read what it says, then let go. */
export async function peek(page, scope = page) {
  const card = scope.locator('.peek').first();
  await expect(card).toBeVisible();
  const box = await card.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  const face = scope.locator('.peek-face');
  await expect(face).toBeVisible({ timeout: 3000 });
  const text = await face.innerText();
  await page.mouse.up();
  await expect(face).toBeHidden();
  return text;
}

export const isChameleonCard = (text) => /You're the Chameleon/i.test(text);
