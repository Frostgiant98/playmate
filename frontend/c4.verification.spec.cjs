const { test } = require('@playwright/test');

test('connect-four two-player win and rematch', async ({ browser }) => {
  test.setTimeout(180000);
  const context1 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const context2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p1 = await context1.newPage();
  const p2 = await context2.newPage();

  await p1.goto('http://127.0.0.1:5173/games/connect-four');
  await p1.fill('#nickname-input', 'RedPlayer');
  await p1.click('#create-btn');
  await p1.waitForURL(/\/room\//);
  const inviteCode = p1.url().split('/room/')[1];

  await p2.goto(`http://127.0.0.1:5173/g/${inviteCode}`);
  await p2.waitForSelector('#join-nickname');
  await p2.fill('#join-nickname', 'YellowPlayer');
  await p2.click('#join-btn');
  await p2.waitForURL(/\/room\//);

  await p1.waitForSelector('[data-column="0"]:not([disabled])');
  await p1.hover('[data-column="0"]');
  await p1.click('[data-column="0"]');
  await p2.waitForFunction(() => document.body.innerText.includes('Your turn'));

  for (const [page, column] of [
    [p2, 6], [p1, 1], [p2, 6], [p1, 2], [p2, 6], [p1, 3],
  ]) {
    await page.waitForFunction((index) => {
      const button = document.querySelector(`[data-column="${index}"]`);
      return Boolean(button && !button.disabled);
    }, column);
    await page.click(`[data-column="${column}"]`);
    await page.waitForTimeout(300);
  }

  await p1.waitForFunction(() => document.body.innerText.includes('Victory — four connected'));
  await p2.waitForFunction(() => document.body.innerText.includes('RedPlayer wins — four connected'));

  await p1.click('#c4-mute-btn');
  await p1.waitForFunction(() => document.body.innerText.includes('Sound off'));

  await p1.click('#c4-rematch-request');
  await p2.waitForTimeout(3000);
  console.log(JSON.stringify({ p2RematchState: (await p2.locator('body').innerText()).slice(-700) }));
  await p2.waitForSelector('#c4-rematch-accept');
  await p2.click('#c4-rematch-accept');
  await p1.waitForFunction(() => document.body.innerText.includes('Round 2'), null, { timeout: 30000 });
  await p2.waitForFunction(() => document.body.innerText.includes('Round 2'), null, { timeout: 30000 });

  const canvasCount = await p1.locator('#c4-phaser-host canvas').count();
  console.log(JSON.stringify({ inviteCode, canvasCount, rematchRound: 2 }));

  await context1.close();
  await context2.close();
});

test('connect-four portrait landscape no overflow', async ({ browser }) => {
  const context1 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const context2 = await browser.newContext({ viewport: { width: 844, height: 390 } });
  const p1 = await context1.newPage();
  const p2 = await context2.newPage();

  await p1.goto('http://127.0.0.1:5173/games/connect-four');
  await p1.fill('#nickname-input', 'PortraitRed');
  await p1.click('#create-btn');
  await p1.waitForURL(/\/room\//);
  const inviteCode = p1.url().split('/room/')[1];

  await p2.goto(`http://127.0.0.1:5173/g/${inviteCode}`);
  await p2.waitForSelector('#join-nickname');
  await p2.fill('#join-nickname', 'LandscapeYellow');
  await p2.click('#join-btn');
  await p2.waitForURL(/\/room\//);

  await p1.waitForSelector('[data-column="0"]:not([disabled])');
  await p1.hover('[data-column="3"]');
  await p1.waitForTimeout(150);
  await p1.click('[data-column="3"]');

  const portraitOverflow = await p1.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  const landscapeOverflow = await p2.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  console.log(JSON.stringify({ inviteCode, portraitOverflow, landscapeOverflow }));

  await context1.close();
  await context2.close();
});
