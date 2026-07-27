import type { Page } from "@playwright/test";

// The game's state lives in `let`/`const` declarations at the top level of a
// classic <script> (js/7DFPS-2014.js), so it sits in the page's global lexical
// scope — reachable by bare name inside page.evaluate(), but NOT as a property
// of `window`. Declared here only to satisfy TypeScript; never read in Node.
declare const controls: any;

export const W = 87;
export const SPACE = 32;

// Shared yardstick: the ceiling for every "was not flung across the world"
// assertion. A normal frame moves the player ~0.3 units; the bugs these specs
// cover moved hundreds.
export const TELEPORT_CEILING_UNITS = 5;

/**
 * Load the game and wait until it has booted. `ready` is an extra in-page
 * predicate for specs that need more than `controls` to exist.
 */
export const bootGame = async (page: Page, ready?: () => boolean) => {
  await page.goto("/index.html");
  await page.waitForFunction(() => typeof controls !== "undefined");
  if (ready) await page.waitForFunction(ready);
};

/**
 * Resolves once `n` animation frames have been served. The game's own animate()
 * loop drives controls.update() on rAF, so awaiting rAF callbacks advances real
 * game frames.
 */
export const stepFrames = (page: Page, n: number) =>
  page.evaluate(
    (count: number) =>
      new Promise<void>((resolve) => {
        let seen = 0;
        const tick = () => {
          seen += 1;
          if (seen >= count) resolve();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
    n,
  );

/** Dispatch a raw key event at `document`, where the controls listen. */
export const keyDown = (page: Page, keyCode: number) =>
  page.evaluate((code: number) => {
    document.dispatchEvent(new KeyboardEvent("keydown", { keyCode: code } as any));
  }, keyCode);

export const keyUp = (page: Page, keyCode: number) =>
  page.evaluate((code: number) => {
    document.dispatchEvent(new KeyboardEvent("keyup", { keyCode: code } as any));
  }, keyCode);

/** Start play, hold W for `frames` real frames, then release it. */
export const walkForward = async (page: Page, frames: number) => {
  await page.evaluate(() => {
    controls.enabled = true;
    document.dispatchEvent(new KeyboardEvent("keydown", { keyCode: 87 } as any)); // W
  });
  await stepFrames(page, frames);
  await keyUp(page, W);
};

/**
 * What pressing ESC does: pointerlockchange sets controls.enabled = false.
 * Returns the position at the instant of pausing, read in the same round-trip
 * so no frame can slip in between and blur the before/after comparison.
 */
export const pausePlay = (page: Page) =>
  page.evaluate(() => {
    controls.enabled = false;
    const p = controls.getObject().position;
    return { x: p.x, y: p.y, z: p.z };
  });

/** What clicking the "Click to play" overlay does. */
export const resumePlay = (page: Page) =>
  page.evaluate(() => {
    controls.enabled = true;
  });

export const readPosition = (page: Page) =>
  page.evaluate(() => {
    const p = controls.getObject().position;
    return { x: p.x, y: p.y, z: p.z };
  });

/** Horizontal (x/z) distance between two positions. */
export const hDist = (
  a: { x: number; z: number },
  b: { x: number; z: number },
) => Math.hypot(a.x - b.x, a.z - b.z);

/**
 * Peg the main thread for `ms`. rAF cannot fire while it spins, so the next
 * frame's `performance.now() - prevTime` really is ~ms — a genuine stalled
 * frame rather than a simulated one.
 */
export const blockMainThread = (page: Page, ms: number) =>
  page.evaluate((duration: number) => {
    const until = performance.now() + duration;
    while (performance.now() < until) {
      /* spin */
    }
  }, ms);
