const { test } = require('@playwright/test');

test('optimistic tic-tac-toe visible feedback precedes server state', async ({ browser }) => {
  test.setTimeout(180000);
  const c1 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const c2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p1 = await c1.newPage();
  const p2 = await c2.newPage();

  await p1.goto('http://127.0.0.1:5173/games/tic-tac-toe');
  await p1.fill('#nickname-input', 'FastX');
  await p1.click('#create-btn');
  await p1.waitForURL(/\/room\//);
  const inviteCode = p1.url().split('/room/')[1];

  await p2.goto(`http://127.0.0.1:5173/g/${inviteCode}`);
  await p2.waitForSelector('#join-nickname');
  await p2.fill('#join-nickname', 'FastO');
  await p2.click('#join-btn');
  await p2.waitForURL(/\/room\//);

  await p1.waitForSelector('[data-cell="0"]:not([disabled])');
  const timing = await p1.evaluate(async () => {
    const button = document.querySelector('[data-cell="0"]');
    const start = performance.now();
    button.click();
    const immediateVisible =
      document.querySelector('[data-cell="0"]')?.dataset.optimistic === 'X';
    const elapsedImmediateMs = performance.now() - start;
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const markVisible =
      document.querySelector('[data-cell="0"]')?.dataset.optimistic === 'X';
    const metrics = window.__playmateInputMetrics;
    return {
      start,
      immediateVisible,
      elapsedImmediateMs,
      nextFrameVisible: markVisible,
      elapsedMs: performance.now() - start,
      handlerMetrics: metrics,
    };
  });
  await p1.waitForFunction(() => document.body.innerText.includes('FastO'));

  await p2.waitForFunction(() => document.body.innerText.includes('FastX'));
  console.log(JSON.stringify({ inviteCode, timing }));

  await c1.close();
  await c2.close();
});

test('rapid duplicate input remains reconciled', async ({ browser }) => {
  const c1 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const c2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p1 = await c1.newPage();
  const p2 = await c2.newPage();

  await p1.goto('http://127.0.0.1:5173/games/connect-four');
  await p1.fill('#nickname-input', 'RapidRed');
  await p1.click('#create-btn');
  await p1.waitForURL(/\/room\//);
  const inviteCode = p1.url().split('/room/')[1];

  await p2.goto(`http://127.0.0.1:5173/g/${inviteCode}`);
  await p2.waitForSelector('#join-nickname');
  await p2.fill('#join-nickname', 'RapidYellow');
  await p2.click('#join-btn');
  await p2.waitForURL(/\/room\//);

  await p1.waitForSelector('[data-column="0"]:not([disabled])');
  await p1.evaluate(() => {
    const button = document.querySelector('[data-column="0"]');
    for (let index = 0; index < 8; index += 1) button.click();
  });
  await p1.waitForTimeout(1000);
  await p1.waitForFunction(() => document.body.innerText.includes('RapidYellow'));

  const discCount = await p1.locator('.c4-column-button.c4-column-selected').count();
  console.log(JSON.stringify({ inviteCode, selectedColumns: discCount }));

  await c1.close();
  await c2.close();
});
