import { test, expect } from "@playwright/test";
import { bootGame } from "./helpers";

// Regression: mouse input must be gated on play state.
//
// Before the fix, the document "mousedown" handler in js/7DFPS-2014.js fired
// shootTriHexMesh() (left button) and rotateTriHexMesh() (right button)
// unconditionally — even while the pointer was NOT locked
// (controls.enabled === false), i.e. while the "Click to play" blocker was still
// showing. Consequences:
//   * the very click that requests pointer lock ALSO spawned a piece,
//   * every click on the overlay mutated game state and grew `triHexMeshes`
//     without bound (the source even comments "This keeps getting longer").
//
// Headless browsers cannot grant pointer lock, so controls.enabled stays false —
// exactly the "not playing" state this test drives. The fix registers the
// handler through the same `whileEnabled` gate PointerLockControls uses for its
// own play-only input.
test.describe("2014-7DFPS input gating", () => {
  test.beforeEach(async ({ page }) => {
    await bootGame(page);
  });

  test("characterization: pointer starts unlocked in headless", async ({
    page,
  }) => {
    const state = await page.evaluate(() => ({
      enabled: controls.enabled,
      pieces: triHexMeshes.length,
    }));
    expect(state.enabled).toBe(false);
    // One held piece exists at startup, nothing spawned yet.
    expect(state.pieces).toBe(1);
  });

  test("left-click while unlocked does not shoot or spawn pieces", async ({
    page,
  }) => {
    // dispatchEvent is synchronous, so before/dispatch/after all happen in one
    // evaluate with no frame in between.
    const { before, after } = await page.evaluate(() => {
      const count = triHexMeshes.length;
      for (let i = 0; i < 12; i += 1) {
        document.dispatchEvent(
          new MouseEvent("mousedown", { button: 0, bubbles: true }),
        );
      }
      return { before: count, after: triHexMeshes.length };
    });
    // Pre-fix this grew by 12; post-fix it must be unchanged.
    expect(after).toBe(before);
  });

  test("right-click while unlocked does not rotate the held piece", async ({
    page,
  }) => {
    // Assert on quaternion.w (identity == 1), not Euler.z: rotateZ multiplies the
    // quaternion, and a click count summing to a multiple of 360deg would wrap
    // back to identity and hide the bug. 5 * 60deg = 300deg avoids that.
    const { before, after } = await page.evaluate(() => {
      const w = heldMesh.quaternion.w;
      for (let i = 0; i < 5; i += 1) {
        document.dispatchEvent(
          new MouseEvent("mousedown", { button: 2, bubbles: true }),
        );
      }
      return { before: w, after: heldMesh.quaternion.w };
    });
    // Pre-fix this rotated by 5 * 60deg (quaternion.w -> cos(150deg) ~= -0.866);
    // post-fix it must be unchanged (still identity, w == 1).
    expect(after).toBeCloseTo(before, 10);
  });
});
