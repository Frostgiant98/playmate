const { test } = require('@playwright/test');

test('two-player mobile flow', async ({ browser }) => {
  test.setTimeout(240000);
  const context1 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const context2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p1 = await context1.newPage();
  const p2 = await context2.newPage();

  await p1.goto('http://127.0.0.1:5173/games/tic-tac-toe');
  await p1.fill('#nickname-input', 'Alice');
  await p1.click('#create-btn');
  await p1.waitForURL(/\/room\//);
  const inviteCode = p1.url().split('/room/')[1];

  await p2.goto(`http://127.0.0.1:5173/g/${inviteCode}`);
  await p2.waitForSelector('#join-nickname');
  await p2.fill('#join-nickname', 'Bob');
  await p2.click('#join-btn');
  await p2.waitForURL(/\/room\//);

  await p1.waitForSelector('[data-cell="0"]:not([disabled])');
  await p2.waitForSelector('[data-cell="0"]');

  for (const [page, cell] of [[p1, 0], [p2, 3], [p1, 1], [p2, 4], [p1, 2]]) {
    await page.waitForFunction((index) => {
      const button = document.querySelector(`[data-cell="${index}"]`);
      return Boolean(button && !button.disabled);
    }, cell);
    await page.click(`[data-cell="${cell}"]`);
  }

  await p1.waitForFunction(() => document.body.innerText.includes('Victory — you won!'));
  await p2.waitForFunction(() => document.body.innerText.includes('Alice wins — good match!'));

  await p1.click('#ttt-rematch-req');
  await p2.waitForSelector('#ttt-rematch-accept');
  await p2.click('#ttt-rematch-accept');
  await p1.waitForFunction(() => document.body.innerText.includes('Round 2'));
  await p2.waitForFunction(() => document.body.innerText.includes('Round 2'));

  await p1.waitForSelector('#ttt-mute-btn');
  await p1.click('#ttt-mute-btn');
  await p1.waitForFunction(() => document.body.innerText.includes('Sound off'));
  await p1.click('#ttt-mute-btn');
  await p1.waitForFunction(() => document.body.innerText.includes('Sound on'));

  await p2.reload();
  await p2.waitForTimeout(3000);
  console.log(JSON.stringify({ p2ReloadState: (await p2.locator('body').innerText()).slice(-800) }));
  await p2.waitForFunction(
    () => document.body.innerText.includes('Round 2') || document.querySelector('#ttt-phaser-host canvas'),
    null,
    { timeout: 30000 },
  );
  await p1.waitForSelector('#ttt-phaser-host canvas');
  await p1.waitForSelector('#ttt-phaser-host canvas');

  p1.once('dialog', (dialog) => dialog.accept());
  await p1.click('.brand');
  await p1.waitForURL('http://127.0.0.1:5173/');
  await p1.setViewportSize({ width: 1280, height: 800 });
  await p1.goto(`http://127.0.0.1:5173/room/${inviteCode}`);
  await p1.waitForFunction(
    () => document.querySelectorAll('#ttt-phaser-host canvas').length > 0,
    null,
    { timeout: 30000 },
  ).catch(() => {});
  const desktopLifecycle = await p1.evaluate(() => ({
    hostCount: document.querySelectorAll('#ttt-phaser-host').length,
    canvasCount: document.querySelectorAll('#ttt-phaser-host canvas').length,
    stageText: document.querySelector('#game-stage')?.textContent?.slice(0, 500),
  }));

  console.log(JSON.stringify({
    inviteCode,
    player1Round2: await p1.getByText('Round 2').count(),
    player2Round2: await p2.getByText('Round 2').count(),
    player1CanvasCount: desktopLifecycle.canvasCount,
    desktopLifecycle,
  }));

  await context1.close();
  await context2.close();
});

test('draw, mute and portrait-landscape layout', async ({ browser }) => {
  test.setTimeout(120000);
  const context1 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const context2 = await browser.newContext({ viewport: { width: 844, height: 390 } });
  const p1 = await context1.newPage();
  const p2 = await context2.newPage();

  await p1.goto('http://127.0.0.1:5173/games/tic-tac-toe');
  await p1.fill('#nickname-input', 'DrawX');
  await p1.click('#create-btn');
  await p1.waitForURL(/\/room\//);
  const inviteCode = p1.url().split('/room/')[1];

  await p2.goto(`http://127.0.0.1:5173/g/${inviteCode}`);
  await p2.waitForSelector('#join-nickname');
  await p2.fill('#join-nickname', 'DrawO');
  await p2.click('#join-btn');
  await p2.waitForURL(/\/room\//);

  await p1.waitForSelector('[data-cell="0"]:not([disabled])');
  for (const [page, cell] of [
    [p1, 0], [p2, 1], [p1, 2], [p2, 4],
    [p1, 3], [p2, 5], [p1, 7], [p2, 6], [p1, 8],
  ]) {
    await page.waitForFunction((index) => {
      const button = document.querySelector(`[data-cell="${index}"]`);
      return Boolean(button && !button.disabled);
    }, cell);
    await page.click(`[data-cell="${cell}"]`);
  }

  await p1.waitForFunction(() => document.body.innerText.includes('Draw — well played!'));
  await p2.waitForFunction(() => document.body.innerText.includes('Draw — well played!'));

  await p1.waitForSelector('#ttt-mute-btn');
  await p1.click('#ttt-mute-btn');
  await p1.waitForFunction(() => document.body.innerText.includes('Sound off'));

  const portraitOverflow = await p1.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  const landscapeOverflow = await p2.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  console.log(JSON.stringify({ inviteCode, portraitOverflow, landscapeOverflow }));

  await context1.close();
  await context2.close();
});
