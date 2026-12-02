// Full-match UI test across two different browser engines: Brave (Chromium) vs Firefox (Gecko, Zen's engine).
// Run:  FULL_GAME=1 npx playwright test e2e/full-game.spec.ts
import { chromium, firefox, expect, test, type Page } from "@playwright/test";

const BRAVE = process.env.BRAVE_PATH ?? "C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe";
const SHOTS = process.env.SHOTS_DIR ?? "e2e";
const BOARD = "svg[aria-label='Ludo board']";

test.skip(!process.env.FULL_GAME, "set FULL_GAME=1 to run the long full-match test");

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Token coordinates only (ignore cursor/transition styling and browser-specific serialisation).
const positions = (P: Page) =>
  P.locator(`${BOARD} g[style*='translate']`).evaluateAll((els) =>
    els.map((e) => {
      const m = (e.getAttribute("style") ?? "").match(/translate\(\s*([-\d.e]+)px,\s*([-\d.e]+)px/);
      return m ? `${Number(m[1]).toFixed(2)},${Number(m[2]).toFixed(2)}` : "?";
    }),
  );
const rotated = (P: Page) => P.locator(`${BOARD} g[data-rotated]`).getAttribute("data-rotated");
const diceFaces = async (P: Page) =>
  (await P.locator("svg[aria-label^='Dice ']").evaluateAll((e) => e.map((x) => x.getAttribute("aria-label")))).sort();
const ownFace = (P: Page) => P.locator("svg[aria-label^='Dice']").last().getAttribute("aria-label");

test("full match: Brave vs Firefox, flips, animations, rematch", async () => {
  test.setTimeout(30 * 60_000);
  const brave = await chromium.launch({ executablePath: BRAVE, headless: false, args: ["--window-position=0,0"] });
  const ff = await firefox.launch({ headless: false });
  const vp = { width: 900, height: 780 };
  const A = await (await brave.newContext({ viewport: vp })).newPage();
  const B = await (await ff.newContext({ viewport: vp })).newPage();

  const errors: string[] = [];
  for (const [name, P] of [["Brave/A", A], ["Firefox/B", B]] as const) {
    P.on("pageerror", (e) => errors.push(`${name} pageerror: ${e.message}`));
    P.on("console", (m) => m.type() === "error" && errors.push(`${name} console: ${m.text()}`));
  }

  // ---------- lobby ----------
  await A.goto("http://localhost:5173/");
  await A.getByRole("button", { name: "Create Game" }).click();
  await A.getByPlaceholder("Player A").fill("Brave");
  await A.getByRole("button", { name: "Create room" }).click();
  const code = (await A.locator(".font-mono.text-5xl").innerText()).trim();
  await B.goto("http://localhost:5173/");
  await B.getByRole("button", { name: "Join Game" }).click();
  await B.getByPlaceholder("Player B").fill("Firefox");
  await B.getByPlaceholder("AB12CD").fill(code);
  await B.getByRole("button", { name: "Join room" }).click();
  await expect(B.getByText("Joined successfully")).toBeVisible();
  await expect(A.getByText("Firefox").first()).toBeVisible();
  await A.getByRole("button", { name: "Start match" }).click();
  await expect(A.getByRole("button", { name: "Exit game" })).toBeVisible();
  await expect(B.getByRole("button", { name: "Exit game" })).toBeVisible();
  await expect(A.getByText(/Fast start/)).toBeVisible();
  await expect(B.getByText(/Fast start/)).toBeVisible();
  await A.screenshot({ path: `${SHOTS}/full-1-start-brave.png` });
  await B.screenshot({ path: `${SHOTS}/full-1-start-firefox.png` });

  // ---------- helpers ----------
  const syncCheck = async (what: string, ms = 5000) => {
    const t = Date.now();
    let last = "";
    while (Date.now() - t < ms) {
      const [pa, pb, da, db, ra, rb] = await Promise.all([positions(A), positions(B), diceFaces(A), diceFaces(B), rotated(A), rotated(B)]);
      last = JSON.stringify({ posEqual: JSON.stringify(pa) === JSON.stringify(pb), da, db, ra, rb });
      if (JSON.stringify(pa) === JSON.stringify(pb) && JSON.stringify(da) === JSON.stringify(db) && ra !== rb) return;
      await sleep(100);
    }
    throw new Error(`Views out of sync after ${what}: ${last}`);
  };

  const stats = { rolls: 0, moves: 0, flips: 0, spinSeen: 0, spinSampled: 0, stepAnimSeen: 0, stepAnimSampled: 0, blurSeen: 0, reloads: 0, maxSyncMs: 0 };
  const overlay = (P: Page) => P.getByText("Flipping sides…");
  const gameOver = async () => (await A.getByRole("heading", { name: /won/ }).count()) > 0 && (await B.getByRole("heading", { name: /won/ }).count()) > 0;

  async function doFlip() {
    const before = await positions(A);
    const [ra, rb] = [await rotated(A), await rotated(B)];
    await B.getByRole("button", { name: /^Flip/ }).click();
    await expect(overlay(A)).toBeVisible({ timeout: 3000 });
    await expect(overlay(B)).toBeVisible({ timeout: 3000 });
    const blur = await A.locator(BOARD).evaluate((e) => (e as SVGElement).style.filter);
    if (blur.includes("blur")) stats.blurSeen++;
    if (stats.flips === 0) {
      await A.screenshot({ path: `${SHOTS}/full-2-flip-overlay-brave.png` });
      await B.screenshot({ path: `${SHOTS}/full-2-flip-overlay-firefox.png` });
    }
    // Controls are locked for the whole overlay on both screens.
    for (const P of [A, B]) {
      for (const b of await P.getByRole("button", { name: /Roll dice|Pick a token|Waiting…/ }).all()) expect(await b.isEnabled()).toBe(false);
    }
    await expect(overlay(A)).toBeHidden({ timeout: 6000 });
    await expect(overlay(B)).toBeHidden({ timeout: 6000 });
    expect(await positions(A)).toEqual(before); // tokens untouched
    expect(await positions(B)).toEqual(before);
    expect(await rotated(A)).not.toBe(ra); // each view turned
    expect(await rotated(B)).not.toBe(rb);
    await expect(B.getByRole("button", { name: /^Flip · \d+s$/ })).toBeDisabled(); // cooldown shown
    stats.flips++;
    await syncCheck("flip");
  }

  async function sampleSpin(P: Page) {
    const seen = new Set<string>();
    for (let i = 0; i < 7; i++) {
      seen.add((await ownFace(P)) ?? "");
      await sleep(55);
    }
    stats.spinSampled++;
    if (seen.size > 1) stats.spinSeen++;
  }

  async function sampleSteps(P: Page) {
    const seen = new Set<string>();
    for (let i = 0; i < 14; i++) {
      seen.add(JSON.stringify(await positions(P)));
      await sleep(40);
    }
    stats.stepAnimSampled++;
    if (seen.size > 2) stats.stepAnimSeen++;
  }

  // ---------- play the whole match through the UI ----------
  const started = Date.now();
  let midShot = false;
  while (!(await gameOver())) {
    if (Date.now() - started > 25 * 60_000) throw new Error("Match did not finish in 25 minutes");
    if ((await overlay(A).count()) || (await overlay(B).count())) {
      await sleep(150);
      continue;
    }
    for (const P of [A, B]) {
      const pick = P.getByRole("button", { name: "Pick a token" });
      const roll = P.getByRole("button", { name: "Roll dice" });
      if (await pick.count()) {
        const tok = P.locator(`${BOARD} g[style*='cursor: pointer']`);
        if (await tok.count()) {
          await tok.first().click({ force: true });
          stats.moves++;
          if (stats.stepAnimSampled < 25) await sampleSteps(P);
          else await sleep(250);
          const t = Date.now();
          await syncCheck("move");
          stats.maxSyncMs = Math.max(stats.maxSyncMs, Date.now() - t);
        }
      } else if ((await roll.count()) && (await roll.isEnabled())) {
        await roll.click();
        stats.rolls++;
        if (stats.spinSampled < 25) await sampleSpin(P);
        else await sleep(300);
        await sleep(450);
        await syncCheck("roll");
      }
    }
    // Player B tries Flip at random moments whenever the button is available.
    const flipBtn = B.getByRole("button", { name: /^Flip$/ });
    if ((await flipBtn.count()) && (await flipBtn.isEnabled()) && Math.random() < 0.15) await doFlip();

    // Mid-game: refresh Firefox and make sure it restores the session and state.
    if (stats.rolls >= 30 && stats.reloads === 0) {
      await B.reload();
      await expect(B.getByRole("button", { name: "Exit game" })).toBeVisible({ timeout: 10_000 });
      await syncCheck("refresh");
      stats.reloads++;
    }
    if (!midShot && stats.rolls >= 40) {
      midShot = true;
      await A.screenshot({ path: `${SHOTS}/full-3-mid-brave.png` });
      await B.screenshot({ path: `${SHOTS}/full-3-mid-firefox.png` });
    }
    await sleep(120);
  }

  // ---------- game over ----------
  await A.screenshot({ path: `${SHOTS}/full-4-over-brave.png` });
  await B.screenshot({ path: `${SHOTS}/full-4-over-firefox.png` });
  const aWon = (await A.getByText("You won!").count()) > 0;
  const bWon = (await B.getByText("You won!").count()) > 0;
  expect(aWon !== bWon).toBe(true); // exactly one winner shown, consistent on both screens

  // ---------- rematch resets everything ----------
  await A.getByRole("button", { name: "Play again" }).click();
  await expect(A.getByText("Waiting for opponent…")).toBeVisible();
  await expect(B.getByRole("button", { name: "Accept rematch" })).toBeVisible();
  await B.getByRole("button", { name: "Accept rematch" }).click();
  await expect(A.getByRole("button", { name: "Exit game" })).toBeVisible();
  await expect(A.getByRole("heading", { name: /won/ })).toHaveCount(0);
  await expect(A.getByText("Controls Blue").first()).toBeVisible(); // ownership reset
  await expect(B.getByText("Controls Green").first()).toBeVisible();
  await expect(B.getByRole("button", { name: /^Flip$/ })).toBeEnabled({ timeout: 5000 }); // cooldown reset
  expect(await rotated(A)).toBe("true");
  expect(await rotated(B)).toBe("false");
  await syncCheck("rematch");

  console.log(
    JSON.stringify({
      minutes: ((Date.now() - started) / 60000).toFixed(1),
      winner: aWon ? "Brave (A)" : "Firefox (B)",
      ...stats,
      spinAnimationRate: `${stats.spinSeen}/${stats.spinSampled}`,
      stepAnimationRate: `${stats.stepAnimSeen}/${stats.stepAnimSampled}`,
      consoleErrors: errors.length,
    }),
  );
  if (errors.length) console.log("ERRORS:\n" + errors.slice(0, 20).join("\n"));
  expect(stats.flips).toBeGreaterThan(0);
  expect(stats.blurSeen).toBe(stats.flips);
  expect(errors.filter((e) => !/favicon|Failed to load resource/.test(e))).toEqual([]);

  await brave.close();
  await ff.close();
});
