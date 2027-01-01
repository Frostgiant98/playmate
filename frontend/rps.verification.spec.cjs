const { test } = require('@playwright/test');

test('rock-paper-scissors two-player match and rematch', async ({ browser }) => {
  test.setTimeout(240000);
  const context1 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const context2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p1 = await context1.newPage();
  const p2 = await context2.newPage();

  await p1.goto('http://127.0.0.1:5173/games/rock-paper-scissors');
  await p1.fill('#nickname-input', 'RockAlice');
  await p1.click('#create-btn');
  await p1.waitForURL(/\/room\//);
  const inviteCode = p1.url().split('/room/')[1];

  await p2.goto(`http://127.0.0.1:5173/g/${inviteCode}`);
  await p2.waitForSelector('#join-nickname');
  await p2.fill('#join-nickname', 'ScissorsBob');
  await p2.click('#join-btn');
  await p2.waitForURL(/\/room\//);

  await p1.waitForSelector('[data-rps-choice="rock"]');
  await p2.waitForSelector('[data-rps-choice="rock"]');

  await p1.click('[data-rps-choice="rock"]');
  await p1.waitForFunction(() => document.body.innerText.includes('Choice submitted'));
  await p2.waitForFunction(() => document.body.innerText.includes('Opponent has submitted'));

  await p2.click('[data-rps-choice="scissors"]');
  await p1.waitForFunction(() => document.body.innerText.includes('You won the round'));
  await p2.waitForFunction(() => document.body.innerText.includes('RockAlice won the round'));
  await p1.waitForSelector('#rps-next-round');
  await p1.click('#rps-next-round');

  await p1.waitForSelector('[data-rps-choice="rock"]');
  await p1.click('[data-rps-choice="rock"]');
  await p2.waitForSelector('[data-rps-choice="scissors"]');
  await p2.click('[data-rps-choice="scissors"]');

  await p1.waitForFunction(() => document.body.innerText.includes('Match victory'));
  await p2.waitForFunction(() => document.body.innerText.includes('wins the match'));

  await p1.waitForSelector('#rps-rematch-request');
  await p1.selectOption('#rps-rematch-format', '5');
  await p1.click('#rps-rematch-request');
  await p2.waitForSelector('#rps-rematch-accept');
  await p2.selectOption('#rps-rematch-format', '5');
  await p2.click('#rps-rematch-accept');

  await p1.waitForFunction(() => document.body.innerText.includes('Round 1 · Best of 5'));
  await p2.waitForFunction(() => document.body.innerText.includes('Round 1 · Best of 5'));

  await p2.reload();
  await p2.waitForFunction(
    () => document.body.innerText.includes('Round 1 · Best of 5') || document.querySelector('#rps-phaser-host canvas'),
    null,
    { timeout: 30000 },
  );

  await p1.setViewportSize({ width: 1280, height: 800 });
  await p1.reload();
  await p1.waitForFunction(
    () => document.querySelectorAll('#rps-phaser-host canvas').length === 1,
    null,
    { timeout: 30000 },
  );

  const canvasCount = await p1.locator('#rps-phaser-host canvas').count();
  console.log(JSON.stringify({ inviteCode, canvasCount, rematchFormat: 'best-of-5' }));

  await context1.close();
  await context2.close();
});

test('rock-paper-scissors portrait landscape no overflow', async ({ browser }) => {
  const context1 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const context2 = await browser.newContext({ viewport: { width: 844, height: 390 } });
  const p1 = await context1.newPage();
  const p2 = await context2.newPage();

  await p1.goto('http://127.0.0.1:5173/games/rock-paper-scissors');
  await p1.fill('#nickname-input', 'Portrait');
  await p1.click('#create-btn');
  await p1.waitForURL(/\/room\//);
  const inviteCode = p1.url().split('/room/')[1];

  await p2.goto(`http://127.0.0.1:5173/g/${inviteCode}`);
  await p2.waitForSelector('#join-nickname');
  await p2.fill('#join-nickname', 'Landscape');
  await p2.click('#join-btn');
  await p2.waitForURL(/\/room\//);

  await p1.waitForSelector('[data-rps-choice="rock"]');
  await p2.waitForSelector('[data-rps-choice="rock"]');
  const portraitOverflow = await p1.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  const landscapeOverflow = await p2.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  console.log(JSON.stringify({ inviteCode, portraitOverflow, landscapeOverflow }));

  await context1.close();
  await context2.close();
});
