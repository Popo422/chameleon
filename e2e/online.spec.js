import { test, expect } from '@playwright/test';
import { peek, isChameleonCard } from './helpers.js';

test('online: 3 phones create, join by code and link, play a full round', async ({ browser }) => {
  const ctxs = await Promise.all([0, 1, 2].map(() => browser.newContext()));
  const [host, p2, p3] = await Promise.all(ctxs.map((c) => c.newPage()));
  const everyone = [host, p2, p3];
  const names = ['Alice', 'Bob', 'Carol'];

  // Host creates.
  await host.goto('/');
  await host.getByRole('button', { name: /Online/ }).click();
  await host.getByLabel('Your name').fill('Alice');
  await host.getByRole('button', { name: /Create a room/ }).click();
  await expect(host).toHaveURL(/\/room\/[A-Z]{4}$/);
  const code = host.url().split('/').pop();
  await expect(host.locator('.code-card')).toContainText(code);

  // Bob joins with the code; Carol opens the invite link.
  await p2.goto('/online');
  await p2.getByLabel('Your name').fill('Bob');
  await p2.getByLabel('Room code').fill(code.toLowerCase());
  await p2.getByRole('button', { name: /^Join/ }).click();
  await expect(p2.getByText(/Waiting for Alice to start/)).toBeVisible();

  await p3.goto(`/room/${code}`);
  await p3.getByLabel('Your name').fill('Carol');
  await p3.getByRole('button', { name: /Join game/ }).click();
  for (const p of everyone) for (const n of names) await expect(p.locator('.player-row', { hasText: n })).toBeVisible();

  // Only the host can change settings.
  await expect(p2.getByRole('combobox')).toBeDisabled();
  await host.getByRole('radio', { name: 'Off' }).click(); // no vote timer
  await expect(p2.getByRole('radio', { name: 'Off' })).toHaveAttribute('aria-checked', 'true');

  await host.getByRole('button', { name: /Deal the cards/ }).click();

  // Everyone sees the same, un-highlighted board and a hidden card.
  for (const p of everyone) {
    await expect(p.locator('.board .cell')).toHaveCount(16);
    await expect(p.locator('.cell--secret, .cell--picked')).toHaveCount(0);
    await expect(p.locator('.peek-face')).toHaveCount(0);
  }

  // Peek: exactly one chameleon, others agree on the word.
  const cards = [];
  for (const p of everyone) cards.push(await peek(p));
  const chamIdx = cards.findIndex(isChameleonCard);
  expect(cards.filter(isChameleonCard)).toHaveLength(1);
  const wordCards = cards.filter((c) => !isChameleonCard(c));
  expect(wordCards[0]).toBe(wordCards[1]);
  const secretWord = wordCards[0].split('\n').map((s) => s.trim()).filter(Boolean)[1];

  // Refresh mid-round keeps your seat and card.
  await p2.reload();
  await expect(p2.locator('.board .cell')).toHaveCount(16);
  expect(await peek(p2)).toBe(cards[1]);

  // Vote: everyone accuses the chameleon (the chameleon votes for someone else).
  await host.getByRole('button', { name: /vote/i }).first().click();
  const chamName = names[chamIdx];
  for (let i = 0; i < 3; i++) {
    const target = i === chamIdx ? names[(i + 1) % 3] : chamName;
    await everyone[i].locator('.vote-option', { hasText: target }).click();
  }

  // Caught → the chameleon picks the secret word on the board.
  const cham = everyone[chamIdx];
  await expect(cham.getByText('They found you!')).toBeVisible();
  for (const p of everyone.filter((x) => x !== cham)) await expect(p.getByText(`${chamName} was the Chameleon`)).toBeVisible();
  cham.on('dialog', (d) => d.accept());
  await cham.locator('.cell--button', { hasText: secretWord }).first().click();
  await cham.getByRole('button', { name: /Lock in/ }).click();

  for (const p of everyone) {
    await expect(p.getByRole('heading', { name: 'Caught, but guessed the word' })).toBeVisible();
    await expect(p.locator('.cell--secret')).toHaveText(secretWord);
  }
  await expect(host.locator('.scoreboard .player-row', { hasText: chamName })).toContainText('1');

  // Next round deals again.
  await host.getByRole('button', { name: /Next round/ }).click();
  for (const p of everyone) await expect(p.getByText(/Round 2/)).toBeVisible();

  await Promise.all(ctxs.map((c) => c.close()));
});

test('online: lobby kick sticks, leaving offline fails loudly, offline taps are sent on reconnect', async ({ browser }) => {
  const ctxs = await Promise.all([0, 1, 2, 3].map(() => browser.newContext()));
  const [host, bob, carol, dan] = await Promise.all(ctxs.map((c) => c.newPage()));
  for (const p of [host, bob, carol, dan]) p.on('dialog', (d) => d.accept());

  await host.goto('/online');
  await host.getByLabel('Your name').fill('Alice');
  await host.getByRole('button', { name: /Create a room/ }).click();
  await expect(host).toHaveURL(/\/room\/[A-Z]{4}$/);
  const code = host.url().split('/').pop();
  for (const [p, name] of [[bob, 'Bob'], [carol, 'Carol'], [dan, 'Dan']]) {
    await p.goto(`/room/${code}`);
    await p.getByLabel('Your name').fill(name);
    await p.getByRole('button', { name: /Join game/ }).click();
    await expect(host.locator('.player-row', { hasText: name })).toBeVisible();
  }

  // Removed from the lobby: told so, and a reload doesn't get them back in.
  await host.getByRole('button', { name: 'Remove Carol' }).click();
  await expect(carol.getByText('You were removed')).toBeVisible();
  await expect(host.locator('.player-row', { hasText: 'Carol' })).toHaveCount(0);
  await carol.reload();
  await expect(carol.getByText('You were removed')).toBeVisible();
  await expect(host.locator('.player-row', { hasText: 'Carol' })).toHaveCount(0);

  // Leaving with no connection says so and keeps the seat (rather than forgetting the room).
  await ctxs[1].setOffline(true);
  await bob.getByRole('button', { name: 'Leave room' }).click();
  await expect(bob.getByText(/Couldn't leave/)).toBeVisible();
  await expect(bob).toHaveURL(new RegExp(`/room/${code}$`));
  await ctxs[1].setOffline(false);
  await expect(host.locator('.player-row', { hasText: 'Bob' })).toBeVisible();

  // A tap made while offline is sent once the connection is back.
  await ctxs[0].setOffline(true);
  await expect(host.locator('.conn-banner')).toBeVisible({ timeout: 30_000 });
  await host.getByRole('radio', { name: 'Off' }).click();
  await ctxs[0].setOffline(false);
  await expect(host.locator('.conn-banner')).toHaveCount(0, { timeout: 30_000 });
  await expect(dan.getByRole('radio', { name: 'Off' })).toHaveAttribute('aria-checked', 'true');

  // Back online, leaving works and the others see it.
  await expect(bob.locator('.conn-banner')).toHaveCount(0, { timeout: 30_000 });
  await bob.getByRole('button', { name: 'Leave room' }).click();
  await expect(bob).toHaveURL(/\/online$/);
  await expect(host.locator('.player-row', { hasText: 'Bob' })).toHaveCount(0);

  await Promise.all(ctxs.map((c) => c.close()));
});
