import { test, expect } from "@playwright/test";
import {
  TELEPORT_CEILING_UNITS,
  bootGame,
  hDist,
  pausePlay,
  readPosition,
  resumePlay,
  stepFrames,
  walkForward,
} from "./helpers";

// Regression: pausing must not fling the player across the world.
//
// js/PointerLockControls.js update() early-returns while `enabled === false`,
// which used to skip the `prevTime = time` assignment at the bottom of the
// function. `prevTime` therefore froze for the whole time the pointer was
// unlocked, and the first frame after re-locking got delta = the entire pause
// duration — an oversized delta that inverts the damping and scales
// displacement with delta^2. A 3s pause moved the player ~3900 units in one
// frame, against a normal frame of ~0.336. Nothing goes NaN, which is why it
// hid for so long, but the fog set up in init() (js/7DFPS-2014.js) is opaque
// white past 750 units and the floor is only 200x200, so the player lands in
// a featureless void with no landmark to navigate back by. Softlock-grade, from
// the most ordinary pointer-lock interaction there is: press ESC, come back.
//
// The delta clamp added later (regression-delta-clamp.spec.ts) independently
// bounds that first frame, so the displacement ceiling below is now
// belt-and-braces. What ONLY the prevTime guard gives is the second assertion
// in the first test: momentum survives the pause instead of being wiped by a
// clamped frame. That is the assertion that fails if the guard is reverted.
test.describe("2014-7DFPS pause teleport", () => {
  test.beforeEach(async ({ page }) => {
    await bootGame(page);
  });

  test("resuming after a pause does not teleport a moving player", async ({
    page,
  }) => {
    // 30 frames of walking, then release: velocity is non-zero but no key is
    // held, which isolates the damping inversion from the impulse term.
    await walkForward(page, 30);
    const paused = await pausePlay(page);

    // Guard against a vacuous pass: if movement were broken outright the player
    // would sit at the origin and every bound below would be trivially met.
    expect(Math.hypot(paused.x, paused.z)).toBeGreaterThan(1);

    // A real wall-clock pause — pre-fix the stale delta IS the elapsed time, so
    // no seed is needed. 600ms already makes the damping factor -5x, worth ~100
    // units of displacement against the ceiling below; longer pauses only buy
    // margin the suite pays for in wall-clock.
    await page.waitForTimeout(600);

    await resumePlay(page);
    await stepFrames(page, 2);
    const resumed = await readPosition(page);

    const displacement = hDist(resumed, paused);
    expect(displacement).toBeLessThan(TELEPORT_CEILING_UNITS);

    // The player must also still be COASTING. Revert the prevTime guard and the
    // resumed frame's delta clamps to MAX_DELTA, where the damping factor is
    // exactly 0 — velocity is wiped and this reads 0. Post-fix it is ~0.5.
    expect(displacement).toBeGreaterThan(0.05);
  });

  test("control case: an idle pause leaves a still player exactly where it was", async ({
    page,
  }) => {
    // No key is ever pressed, so velocity stays zero. This case was ALWAYS
    // clean, even pre-fix — it is here to prove the prevTime guard does not
    // over-correct and start nudging a stationary player. Paused frames still
    // run update() (it early-returns through the guard), so stepping them
    // exercises it; with no velocity to inflate, no wall-clock pause is needed.
    const paused = await pausePlay(page);
    await stepFrames(page, 20);

    await resumePlay(page);
    await stepFrames(page, 2);
    const resumed = await readPosition(page);

    expect(resumed.x).toBeCloseTo(paused.x, 6);
    expect(resumed.z).toBeCloseTo(paused.z, 6);
    // y is pinned by the floor clamp at the bottom of update().
    expect(resumed.y).toBeCloseTo(10, 6);
  });
});
