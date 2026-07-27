import { test, expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import {
  W,
  bootGame,
  hDist,
  keyDown,
  keyUp,
  pausePlay,
  readPosition,
  resumePlay,
  stepFrames,
} from "./helpers";

// `objects` is a page global; see the note in helpers.ts.
declare const controls: any;
declare const objects: any[];

// Regression: input that lands while the game is PAUSED must not reach the
// controls. Pre-fix, holding Space against the "Click to play" overlay launched
// the player into the fog ceiling the moment they re-locked.
//
// Two halves were both required, and this is why the bug needed a box:
//
//   * js/PointerLockControls.js onKeyDown case 32 did `velocity.y += 350` with
//     no `enabled` gate — the third ungated input handler in this family, after
//     mousedown and contextmenu. The gate now lives at the listener registration
//     site so the fourth handler cannot repeat it.
//   * js/7DFPS-2014.js animate() calls `controls.isOnObject(...)` every frame
//     unconditionally, so it keeps re-arming `canJump` even while paused. A
//     player parked on a box keeps raycast-hitting the box under them, so every
//     single Space press passes the `canJump === true` check and banks another
//     350. During normal play the first jump leaves the box and disarms canJump,
//     which is exactly why this only bites while paused.
//
// Measured pre-fix: frame-interleaved paused Space keydowns (what keyboard
// auto-repeat does against the overlay) then resume → the player climbed ~97
// units per frame at 25 presses. A legitimate jump from the same spot is ~5.8
// units on the first frame. Nothing goes NaN, so it lands the player in the same
// featureless white-fog void as the prevTime teleport — THREE.Fog is opaque past
// 750 units (js/7DFPS-2014.js:126) and the floor is only 200x200.
//
// The gate covers keydown ONLY. keyup deliberately stays ungated: a gated keyup
// would let a movement key latch across a pause and never clear. The last two
// tests here pin both sides of that asymmetry.
test.describe("2014-7DFPS paused input gate", () => {
  test.beforeEach(async ({ page }) => {
    await bootGame(
      page,
      () => typeof objects !== "undefined" && objects.length > 0,
    );
  });

  // Teleport the player to stand on top of a box. Boxes are 20x20x20 with their
  // centre at box.position.y, so the top face is box.position.y + 10. The ground
  // raycast (js/7DFPS-2014.js:220-223) starts at player.y - 10, points down, and
  // has far = 10. So the ray origin must sit ABOVE the top face and within 10
  // units of it: origin in [top, top + 10], i.e. player.y in
  // [box.position.y + 20, box.position.y + 30].
  //
  // +25 sits in the middle of that band (the ray hits the top face at t = 5).
  // Do NOT use +20: the origin would land exactly on the top face, which does
  // not register (t = 0 on the boundary), the player starts falling, and one
  // frame later the origin is INSIDE the box where the only surface in range is
  // a back-facing bottom face — so they drop straight through it instead of
  // standing on it.
  //
  // Box positions are randomised at init (js/7DFPS-2014.js:159-169), so read the
  // real coordinates rather than hardcoding them.
  const parkOnBox = (page: Page) =>
    page.evaluate(() => {
      const box = objects.reduce((tallest: any, candidate: any) =>
        candidate.position.y > tallest.position.y ? candidate : tallest,
      );
      const p = controls.getObject().position;
      p.set(box.position.x, box.position.y + 25, box.position.z);
      controls.enabled = true;
      return { standingY: p.y };
    });

  /**
   * Auto-repeat a key one press per frame, in-page. The interleaving matters:
   * what re-arms canJump is a frame elapsing between presses, so a burst of
   * keydowns inside a single evaluate would only ever bank one jump, even
   * pre-fix.
   */
  const autoRepeat = (page: Page, keyCode: number, presses: number) =>
    page.evaluate(
      ([code, count]: number[]) =>
        new Promise<void>((resolve) => {
          let sent = 0;
          const press = () => {
            document.dispatchEvent(
              new KeyboardEvent("keydown", { keyCode: code } as any),
            );
            sent += 1;
            if (sent >= count) resolve();
            else requestAnimationFrame(press);
          };
          requestAnimationFrame(press);
        }),
      [keyCode, presses],
    );

  test("paused Space presses do not accumulate into a launch on resume", async ({
    page,
  }) => {
    const { standingY } = await parkOnBox(page);

    // Two live frames so the raycast arms canJump and the player settles at rest
    // on the box.
    await stepFrames(page, 2);
    const parked = await readPosition(page);

    // Guard against a vacuous pass: if parking silently failed the player would
    // be falling to the floor (y = 10) and every assertion below would be
    // trivially satisfied by a body that simply never moves up.
    expect(Math.abs(parked.y - standingY)).toBeLessThan(1);

    await pausePlay(page);
    // 12 presses bank 4200 in velocity.y pre-fix, ~70 units on the first resumed
    // frame — still ~3.5x over the ceiling below, at half the wall-clock of 25.
    await autoRepeat(page, 32, 12);

    const beforeResume = await readPosition(page);
    // Physics does not run while disabled, so the pause itself must not have
    // moved anyone.
    expect(Math.abs(beforeResume.y - parked.y)).toBeLessThan(1);

    await resumePlay(page);
    await stepFrames(page, 3);
    const afterResume = await readPosition(page);

    // A real jump from a standstill is ~5.8 units on its first frame, so 20 is a
    // ceiling no legitimate single jump can reach while still catching the
    // banked-jump case by several times over.
    expect((afterResume.y - beforeResume.y) / 3).toBeLessThan(20);
  });

  test("control case: a live Space press from the same spot still jumps", async ({
    page,
  }) => {
    // Proves the gate is not over-broad. If it swallowed enabled-path keydowns
    // too, jumping would be dead and the test above would pass for the wrong
    // reason.
    await parkOnBox(page);
    await stepFrames(page, 2);

    const before = await readPosition(page);
    await keyDown(page, 32);
    await stepFrames(page, 2);
    const after = await readPosition(page);

    // Some rise, but nowhere near the banked-jump blowup.
    expect(after.y).toBeGreaterThan(before.y);
    expect(after.y - before.y).toBeLessThan(40);
  });

  test("a movement key pressed during a pause does not latch", async ({
    page,
  }) => {
    // The non-Space half of the gate. Pre-fix, W pressed against the overlay set
    // moveForward = true and the player walked off on resume with no key held.
    const paused = await pausePlay(page);
    await keyDown(page, W);
    await stepFrames(page, 5);

    await resumePlay(page);
    await stepFrames(page, 30);
    const resumed = await readPosition(page);
    await keyUp(page, W);

    // Velocity starts at zero here, so post-fix the player must not move at all.
    // A latched key ramps toward 400/s and covers ~10 units over 30 frames.
    expect(hDist(resumed, paused)).toBeLessThan(1);
  });

  test("movement keys released during a pause do not stay latched", async ({
    page,
  }) => {
    // The mirror image, and the tripwire for the asymmetry the gate depends on:
    // keydown is gated but keyup is NOT, so a key pressed while playing and
    // released while paused must still clear. If someone ever "tidies up" by
    // gating keyup as well, moveForward would survive the pause and the player
    // would walk off on resume with no key held.
    await resumePlay(page);
    await keyDown(page, W);
    await stepFrames(page, 10);

    // Release W while paused — the overlay is up, but the browser still delivers
    // the keyup.
    const paused = await pausePlay(page);
    await keyUp(page, W);

    await resumePlay(page);
    await stepFrames(page, 20);
    const resumed = await readPosition(page);

    // Residual momentum is expected and correct (velocity deliberately survives
    // a pause), but it decays. A still-latched key would keep applying 400/s and
    // travel far further than the coast-down.
    expect(hDist(resumed, paused)).toBeLessThan(15);
  });
});
