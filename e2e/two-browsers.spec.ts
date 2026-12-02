import { expect, test, type Browser, type Page } from "@playwright/test";

const BOARD = "svg[aria-label='Ludo board']";

async function twoPlayers(browser: Browser, viewport?: { width: number; height: number }) {
  // Two fully separate browser contexts = two different browsers / sessions.
  const ctxA = await browser.newContext({ viewport });
  const ctxB = await browser.newContext({ viewport });
  const A = await ctxA.newPage();
  const B = await ctxB.newPage();
  await A.goto("/");
  await A.getByRole("button", { name: "Create Game" }).click();
  await A.getByPlaceholder("Player A").fill("Alice");
  await A.getByRole("button", { name: "Create room" }).click();
  const code = (await A.locator(".font-mono.text-5xl").innerText()).trim();
  expect(code).toMatch(/^[A-HJKMNP-Z2-9]{6}$/);

  await B.goto("/");
  await B.getByRole("button", { name: "Join Game" }).click();
  await B.getByPlaceholder("AB12CD").fill("QQQQQQ");
  await B.getByPlaceholder("Player B").fill("Bob");
  await B.getByRole("button", { name: "Join room" }).click();
  await expect(B.getByText("Invalid room code")).toBeVisible();
  await B.getByPlaceholder("AB12CD").fill(code.toLowerCase());
  await B.getByRole("button", { name: "Join room" }).click();
  await expect(B.getByText("Joined successfully")).toBeVisible();
  return { A, B, code, ctxA, ctxB };
}

async function startMatch(A: Page, B: Page) {
  await A.getByRole("button", { name: "Start match" }).click();
  await expect(A.getByRole("button", { name: "Exit game" })).toBeVisible();
  await expect(B.getByRole("button", { name: "Exit game" })).toBeVisible();
}

test("create/join, third player blocked, synced play, flip, cooldown survives refresh", async ({ browser }) => {
  const { A, B, code, ctxA, ctxB } = await twoPlayers(browser);

  await expect(A.getByText("Bob").first()).toBeVisible();
  const ctxC = await browser.newContext();
  const C = await ctxC.newPage();
  await C.goto("/");
  await C.getByRole("button", { name: "Join Game" }).click();
  await C.getByPlaceholder("AB12CD").fill(code);
  await C.getByRole("button", { name: "Join room" }).click();
  await expect(C.getByText("Room is full")).toBeVisible();

  await startMatch(A, B);

  // Flip button is visible to B only.
  const flipBtn = B.getByRole("button", { name: /^Flip/ });
  await expect(flipBtn).toBeVisible();
  await expect(A.getByRole("button", { name: /^Flip/ })).toHaveCount(0);

  // Initial ownership (shown in both cards on both screens).
  await expect(A.getByText("Controls Blue").first()).toBeVisible();
  await expect(B.getByText("Controls Green").first()).toBeVisible();

  // B cannot roll on A's turn; A rolls.
  await expect(B.getByRole("button", { name: "Waiting…" })).toBeDisabled();
  await A.getByRole("button", { name: "Roll dice" }).click();

  // Resolve A's turn (pick a token if a 6 was rolled) until Flip becomes available.
  for (let i = 0; i < 40; i++) {
    const pick = A.getByRole("button", { name: "Pick a token" });
    if (await pick.isVisible().catch(() => false)) {
      await A.locator(`${BOARD} g[style*='cursor: pointer']`).first().click({ force: true });
    }
    if (await flipBtn.isEnabled().catch(() => false)) break;
    await A.waitForTimeout(300);
  }
  await expect(flipBtn).toBeEnabled({ timeout: 15_000 });
  await B.waitForTimeout(1200); // let token animations settle on both screens
  const tokenPositions = (P: Page) =>
    P.locator(`${BOARD} g[style*='translate']`).evaluateAll((els) => els.map((e) => e.getAttribute("style")));
  const rotation = (P: Page) => P.locator(`${BOARD} g[data-rotated]`).getAttribute("data-rotated");
  const posBefore = await tokenPositions(A);
  // Each player sees their own colour at the bottom: Blue (A) is turned 180°, Green (B) is not.
  expect(await rotation(A)).toBe("true");
  expect(await rotation(B)).toBe("false");
  await flipBtn.click();

  // Both players see the synchronized overlay, then the swapped ownership.
  await expect(A.getByText("Flipping sides…")).toBeVisible();
  await expect(B.getByText("Flipping sides…")).toBeVisible();
  await expect(A.getByText("Flipping sides…")).toBeHidden({ timeout: 6000 });
  await expect(B.getByText("Flipping sides…")).toBeHidden({ timeout: 6000 });
  await expect(A.getByText("Controls Green").first()).toBeVisible();
  await expect(B.getByText("Controls Blue").first()).toBeVisible();

  // Token positions untouched by the flip, on both screens...
  expect(await tokenPositions(B)).toEqual(posBefore);
  expect(await tokenPositions(A)).toEqual(posBefore);
  // ...but each view turned so the colour you now control faces you.
  expect(await rotation(A)).toBe("false");
  expect(await rotation(B)).toBe("true");

  // Cooldown is shown on B and survives a refresh.
  const cd = B.getByRole("button", { name: /^Flip · \d+s$/ });
  await expect(cd).toBeDisabled();
  const before = Number((await cd.innerText()).match(/(\d+)s/)![1]);
  await B.reload();
  const afterRefresh = B.getByRole("button", { name: /^Flip · \d+s$/ });
  await expect(afterRefresh).toBeVisible();
  const left = Number((await afterRefresh.innerText()).match(/(\d+)s/)![1]);
  expect(left).toBeLessThanOrEqual(before);
  await expect(B.getByText("Controls Blue").first()).toBeVisible(); // session + state restored
  // ...and it eventually becomes usable again (the 10s cooldown elapsed on the server).
  await expect(B.getByRole("button", { name: /^Flip$/ })).toBeEnabled({ timeout: 20_000 });

  await ctxA.close();
  await ctxB.close();
  await ctxC.close();
});

test("disconnect pauses the match, reconnect resumes it, exit forfeits", async ({ browser }) => {
  const { A, B, ctxB } = await twoPlayers(browser);
  await startMatch(A, B);

  await B.close(); // B's tab goes away -> socket disconnects
  await expect(A.getByText(/disconnected\. Game paused/)).toBeVisible({ timeout: 15_000 });
  await expect(A.getByRole("button", { name: "Roll dice" })).toBeDisabled();

  // B comes back in a new tab of the same browser (same saved session token).
  const B2 = await ctxB.newPage();
  await B2.goto("/");
  await expect(B2.getByRole("button", { name: "Exit game" })).toBeVisible({ timeout: 10_000 });
  await expect(A.getByText(/Game paused/)).toBeHidden({ timeout: 10_000 });
  await expect(A.getByRole("button", { name: "Roll dice" })).toBeEnabled();

  // B exits (with confirm) -> A wins by forfeit.
  await B2.getByRole("button", { name: "Exit game" }).click();
  await B2.getByRole("button", { name: "Leave", exact: true }).click();
  await expect(A.getByText("You won!")).toBeVisible();
  await expect(A.getByText("Opponent left the game")).toBeVisible();
  await expect(B2.getByRole("button", { name: "Create Game" })).toBeVisible();
});

test("mobile layout: board fits the viewport and controls stay reachable", async ({ browser }) => {
  const { A, B, ctxA, ctxB } = await twoPlayers(browser, { width: 390, height: 780 });
  await startMatch(A, B);
  for (const P of [A, B]) {
    const box = (await P.locator(BOARD).boundingBox())!;
    expect(box.width).toBeLessThanOrEqual(390);
    expect(Math.abs(box.width - box.height)).toBeLessThan(2);
    const noHScroll = await P.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    expect(noHScroll).toBe(true);
  }
  await expect(B.getByRole("button", { name: /^Flip/ })).toBeInViewport();
  await expect(A.getByRole("button", { name: "Roll dice" })).toBeInViewport();
  await B.screenshot({ path: "e2e/mobile-B.png" });
  await ctxA.close();
  await ctxB.close();
});
