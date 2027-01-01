const { test } = require('@playwright/test');

test('two-player mobile flow', async ({ browser }) => {
  test.setTimeout(120000);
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

  await p1.waitForFunction(() => document.body.innerText.includes('You win!'));
  await p2.waitForFunction(() => document.body.innerText.includes('Alice wins!'));

  await p1.click('#ttt-rematch-req');
  await p2.waitForSelector('#ttt-rematch-accept');
  await p2.click('#ttt-rematch-accept');
  await p1.waitForFunction(() => document.body.innerText.includes('Round 2'));
  await p2.waitForFunction(() => document.body.innerText.includes('Round 2'));

  await p1.click('.brand');
  await p1.waitForURL('http://127.0.0.1:5173/');
  await p1.setViewportSize({ width: 1280, height: 800 });
  await p1.goto(`http://127.0.0.1:5173/room/${inviteCode}`);
  await p1.waitForSelector('#ttt-phaser-host canvas');

  console.log(JSON.stringify({
    inviteCode,
    player1Round2: await p1.getByText('Round 2').count(),
    player2Round2: await p2.getByText('Round 2').count(),
    player1CanvasCount: await p1.locator('#ttt-phaser-host canvas').count(),
  }));

  await context1.close();
  await context2.close();
});
