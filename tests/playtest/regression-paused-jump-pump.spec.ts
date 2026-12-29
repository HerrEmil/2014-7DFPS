import { test, expect, type Page } from "@playwright/test";
import {
  SPACE,
  W,
  autoRepeat,
  bootGame,
  hDist,
  keyDown,
  keyUp,
  pausePlay,
  readPosition,
  resumePlay,
  stepFrames,
} from "./helpers";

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
// featureless white-fog void as the prevTime teleport (see
// regression-pause-teleport.spec.ts for the fog geometry).
//
// The gate covers keydown ONLY. keyup deliberately stays ungated: a gated keyup
// would let a movement key latch across a pause and never clear. The last two
// tests here pin both sides of that asymmetry.
test.describe("2014-7DFPS paused input gate", () => {
  test.beforeEach(async ({ page }) => {
    await bootGame(page);
  });

  // Teleport the player to stand on top of a box. Boxes are 20x20x20 with their
  // centre at box.position.y, so the top face is box.position.y + 10. The ground
  // raycast (in animate(), js/7DFPS-2014.js) starts at player.y - 10, points
  // down, and has far = 10. So the ray origin must sit ABOVE the top face and
  // within 10 units of it: origin in [top, top + 10], i.e. player.y in
  // [box.position.y + 20, box.position.y + 30].
  //
  // +25 sits in the middle of that band (the ray hits the top face at t = 5).
  // Do NOT use +20: the origin would land exactly on the top face, which does
  // not register (t = 0 on the boundary), the player starts falling, and one
  // frame later the origin is INSIDE the box where the only surface in range is
  // a back-facing bottom face — so they drop straight through it instead of
  // standing on it.
  //
  // Box positions are randomised in init() (js/7DFPS-2014.js), so read the
  // real coordinates rather than hardcoding them.
  //
  // Resuming goes through the shared seam rather than assigning play state in
  // the evaluate. update() is a no-op while paused, so the extra round-trip
  // cannot let a frame move anyone in between.
  const parkOnBox = async (page: Page) => {
    const parked = await page.evaluate(() => {
      const box = objects.reduce((tallest: any, candidate: any) =>
        candidate.position.y > tallest.position.y ? candidate : tallest,
      );
      const p = controls.getObject().position;
      p.set(box.position.x, box.position.y + 25, box.position.z);
      return { standingY: p.y };
    });
    await resumePlay(page);
    return parked;
  };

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
    // Auto-repeat matters here: what re-arms canJump is a frame elapsing between
    // presses, so a burst of keydowns inside a single evaluate would only ever
    // bank one jump, even pre-fix. 12 presses bank 4200 in velocity.y pre-fix,
    // ~70 units on the first resumed frame — still ~3.5x over the ceiling below,
    // at half the wall-clock of 25.
    await autoRepeat(page, SPACE, 12);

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
    await keyDown(page, SPACE);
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
    await stepFrames(page, 60);
    const resumed = await readPosition(page);

    // Residual momentum is expected and correct (velocity deliberately survives
    // a pause), but it decays: walking speed tops out at 400 / DAMPING = 40
    // units/s, so a coast-down can never cover more than 40 / DAMPING = 4 units,
    // however many frames it gets. A still-latched key keeps walking at up to
    // 40 units/s instead: ~20 units over these 60 frames.
    expect(hDist(resumed, paused)).toBeLessThan(5);
  });
});

test("leaving the window clears movement even when keyup goes elsewhere", async ({ page }) => {
  await bootGame(page);
  // Blur before a frame can add momentum, isolating the held key.
  await page.evaluate((code) => {
    setPlaying(true);
    document.dispatchEvent(new KeyboardEvent("keydown", { keyCode: code } as any));
    window.dispatchEvent(new Event("blur"));
    setPlaying(false);
  }, W);
  const paused = await readPosition(page);
  await resumePlay(page);
  await stepFrames(page, 30);
  expect(hDist(await readPosition(page), paused)).toBeLessThan(1);
});
