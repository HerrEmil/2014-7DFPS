import type { Page } from "@playwright/test";

// The game's state lives in `let`/`const` declarations at the top level of a
// classic <script> (js/7DFPS-2014.js), so it sits in the page's global lexical
// scope — reachable by bare name inside page.evaluate(), but NOT as a property
// of `window`. Declared here only to satisfy TypeScript; never read in Node.
// `declare global` makes these visible to every spec that imports this module,
// so specs need no per-file declare blocks.
declare global {
  const controls: any;
  const heldMesh: any;
  const objects: any[];
  const triHexMeshes: any[];
  const setPlaying: (playing: boolean) => void;
}

export const W = 87;
export const SPACE = 32;

// Shared yardstick: the ceiling for every "was not flung across the world"
// assertion. A normal frame moves the player ~0.3 units; the bugs these specs
// cover moved hundreds.
export const TELEPORT_CEILING_UNITS = 5;

/**
 * Load the game and wait until init() has run — the canvas is the last thing
 * it appends, so every game global exists once it is in the DOM.
 */
export const bootGame = async (page: Page) => {
  await page.goto("/index.html");
  await page.waitForFunction(() => document.querySelector("canvas") !== null);
};

// In-page rAF loop shared by stepFrames and autoRepeat: resolves after `count`
// callbacks, optionally dispatching a keydown at the top of each one.
const rafFrames = (page: Page, count: number, keyCode?: number) =>
  page.evaluate(
    (opts: { count: number; keyCode?: number }) =>
      new Promise<void>((resolve) => {
        let seen = 0;
        const tick = () => {
          if (opts.keyCode !== undefined)
            document.dispatchEvent(
              new KeyboardEvent("keydown", { keyCode: opts.keyCode } as any),
            );
          seen += 1;
          if (seen >= opts.count) resolve();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
    { count, keyCode },
  );

/**
 * Resolves once `n` animation frames have been served. The game's own animate()
 * loop drives controls.update() on rAF, so awaiting rAF callbacks advances real
 * game frames.
 */
export const stepFrames = (page: Page, n: number) => rafFrames(page, n);

/**
 * Auto-repeat a key one press per frame, in-page: each press is separated by a
 * real rAF frame, unlike a burst of keydowns inside a single evaluate.
 */
export const autoRepeat = (page: Page, keyCode: number, presses: number) =>
  rafFrames(page, presses, keyCode);

/** Dispatch a raw key event at `document`, where the controls listen. */
const dispatchKey = (type: "keydown" | "keyup") => (page: Page, keyCode: number) =>
  page.evaluate(
    (opts: { type: string; keyCode: number }) => {
      document.dispatchEvent(
        new KeyboardEvent(opts.type, { keyCode: opts.keyCode } as any),
      );
    },
    { type, keyCode },
  );

export const keyDown = dispatchKey("keydown");
export const keyUp = dispatchKey("keyup");

export const readPosition = (page: Page) =>
  page.evaluate(() => {
    const p = controls.getObject().position;
    return { x: p.x, y: p.y, z: p.z };
  });

/**
 * What clicking the "Click to play" overlay does, driven through the game's own
 * play/pause seam. Playwright cannot grant a real pointer lock, so the seam is
 * driven directly.
 */
export const resumePlay = (page: Page) =>
  page.evaluate(() => setPlaying(true));

/**
 * What pressing ESC does, through the same seam, plus the position at the
 * instant of pausing — stable from here on, since update() is a no-op once
 * paused.
 */
export const pausePlay = async (page: Page) => {
  await page.evaluate(() => setPlaying(false));
  return readPosition(page);
};

/** Start play, hold W for `frames` real frames, then release it. */
export const walkForward = async (page: Page, frames: number) => {
  await resumePlay(page);
  await keyDown(page, W);
  await stepFrames(page, frames);
  await keyUp(page, W);
};

/**
 * Dispatch `presses` mousedowns of `button` at `document` and report the weapon
 * state before/after. One round-trip: dispatchEvent is synchronous, so no frame
 * lands between the two reads.
 */
export const clickProbe = (page: Page, button: number, presses: number) =>
  page.evaluate(
    (opts: { button: number; presses: number }) => {
      const snapshot = () => ({
        pieces: triHexMeshes.length,
        rotation: heldMesh.quaternion.w as number,
      });
      const before = snapshot();
      for (let i = 0; i < opts.presses; i += 1) {
        document.dispatchEvent(
          new MouseEvent("mousedown", { button: opts.button, bubbles: true }),
        );
      }
      return { before, after: snapshot() };
    },
    { button, presses },
  );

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
