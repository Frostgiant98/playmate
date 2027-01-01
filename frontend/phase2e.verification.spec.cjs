const { test } = require('@playwright/test');

test('Playmate shell theme routes and active-room return', async ({ browser }) => {
  test.setTimeout(240000);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();

  await page.goto('http://127.0.0.1:5173/');
  await page.waitForSelector('.game-grid');
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');

  await page.click('#theme-toggle');
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  await page.reload();
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');

  await page.click('a[href="/games/tic-tac-toe"]');
  await page.waitForSelector('#create-challenge-form');
  await page.fill('#nickname-input', 'ShellPlayer');
  await page.click('#create-btn');
  await page.waitForURL(/\/room\//);
  const inviteCode = page.url().split('/room/')[1];
  const guestContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const guest = await guestContext.newPage();
  await guest.goto(`http://127.0.0.1:5173/g/${inviteCode}`);
  await guest.waitForSelector('#join-nickname');
  await guest.fill('#join-nickname', 'GuestShell');
  await guest.click('#join-btn');
  await guest.waitForURL(/\/room\//);
  await page.waitForSelector('#ttt-phaser-host canvas');
  await guest.waitForSelector('#ttt-phaser-host canvas');

  page.once('dialog', (dialog) => dialog.accept());
  await page.click('.compact-icon-button');
  await page.waitForURL('http://127.0.0.1:5173/');
  await page.waitForSelector('.recent-list');
  await page.click(`a[href="/room/${inviteCode}"]`);
  await page.waitForURL(/\/room\//);
  await page.waitForSelector('#ttt-phaser-host canvas');
  const canvasCount = await page.locator('#ttt-phaser-host canvas').count();

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  console.log(JSON.stringify({ inviteCode, canvasCount, overflow, theme: 'dark' }));

  await context.close();
});

test('desktop shell and invitation route', async ({ browser }) => {
  test.setTimeout(180000);
  const context1 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const context2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const host = await context1.newPage();
  const guest = await context2.newPage();

  await host.goto('http://127.0.0.1:5173/games/connect-four');
  await host.fill('#nickname-input', 'HostShell');
  await host.click('#create-btn');
  await host.waitForURL(/\/room\//);
  const inviteCode = host.url().split('/room/')[1];

  await guest.goto(`http://127.0.0.1:5173/g/${inviteCode}`);
  await guest.waitForSelector('#join-room-form');
  await guest.fill('#join-nickname', 'GuestShell');
  await guest.click('#join-btn');
  await guest.waitForURL(/\/room\//);

  await host.waitForFunction(
    () => document.body.innerText.includes('Your turn') || document.body.innerText.includes('turn'),
    null,
    { timeout: 30000 },
  ).catch(() => {});
  await guest.waitForFunction(
    () => document.body.innerText.includes('turn') || document.querySelector('#c4-phaser-host canvas'),
    null,
    { timeout: 30000 },
  ).catch(() => {});
  const hostOverflow = await host.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  const guestOverflow = await guest.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  console.log(JSON.stringify({ inviteCode, hostOverflow, guestOverflow }));

  await context1.close();
  await context2.close();
});
