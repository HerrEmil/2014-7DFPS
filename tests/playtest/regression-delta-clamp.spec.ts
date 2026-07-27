import { test, expect } from "@playwright/test";
import {
  TELEPORT_CEILING_UNITS,
  blockMainThread,
  bootGame,
  hDist,
  readPosition,
  stepFrames,
  walkForward,
} from "./helpers";

// Regression: one slow frame must not fling the player across the world.
//
// js/PointerLockControls.js update() damps horizontal velocity by multiplying it
// by (1 - DAMPING * delta), which is only a decay while delta < 1 / DAMPING.
// Past that the factor goes NEGATIVE — velocity is inverted and amplified, and
// the translate on the same frame moves the player by that blown-up velocity
// times the same oversized delta, so displacement scales with delta^2.
//
// The prevTime guard (regression-pause-teleport.spec.ts) closed only the PAUSED
// route to a large delta. It did nothing for the enabled path: any real stall —
// GC, a background tab, a slow machine, or this game's own unbounded
// triHexMeshes growth as frames get heavier — produces the same oversized delta
// while the player is actively playing. Measured pre-fix: a 1.2s stall mid-walk
// produced a 332-unit sign-flipped hop in a single frame.
//
// The fix clamps delta to MAX_DELTA (= 1 / DAMPING). At the limit the damping
// factor is exactly 0 — velocity is killed, never inverted — so the clamp
// degrades to "a stalled frame costs you your momentum", the right behaviour for
// a frame that never really happened.
test.describe("2014-7DFPS oversized frame delta", () => {
  test.beforeEach(async ({ page }) => {
    await bootGame(page);
  });

  test("a stalled frame during play neither teleports nor reverses the player", async ({
    page,
  }) => {
    // Walk, then release. With no key held the impulse term contributes nothing
    // and this isolates the damping inversion — the half the prevTime guard does
    // not cover.
    await walkForward(page, 30);
    const before = await readPosition(page);

    // Non-vacuity, two ways. First: the player must actually have walked, which
    // doubles as proof that the clamp does not throttle ordinary frames.
    expect(Math.hypot(before.x, before.z)).toBeGreaterThan(1);

    // Second: they must still be coasting, so the stalled frame has a velocity
    // to invert. Sample the direction over real frames rather than assuming it
    // from the yaw, which pointer-lock mouse input could have changed.
    await stepFrames(page, 2);
    const coasting = await readPosition(page);
    const dirX = coasting.x - before.x;
    const dirZ = coasting.z - before.z;
    const dirLen = Math.hypot(dirX, dirZ);
    expect(dirLen).toBeGreaterThan(0);

    // Controls stay enabled throughout, so the prevTime guard never engages and
    // this really is the enabled path. 400ms makes the damping factor -3x, worth
    // ~42 units of sign-flipped hop against the 5-unit ceiling.
    await blockMainThread(page, 400);
    await stepFrames(page, 1);
    const after = await readPosition(page);

    // Magnitude: pre-fix, hundreds of units in one frame.
    expect(hDist(after, coasting)).toBeLessThan(TELEPORT_CEILING_UNITS);

    // ...and sign, which is the actual signature of the bug — a negative damping
    // factor sends the player backwards along their own velocity vector. This is
    // also the assertion that catches someone raising DAMPING without lowering
    // MAX_DELTA, where the magnitude bound can pass by luck.
    const projection =
      ((after.x - coasting.x) * dirX + (after.z - coasting.z) * dirZ) / dirLen;
    expect(projection).toBeGreaterThan(-1);
  });
});
