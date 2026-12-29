import { test, expect } from "@playwright/test";
import { bootGame, clickProbe } from "./helpers";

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
    const { enabled, pieces } = await page.evaluate(() => ({
      enabled: controls.enabled,
      pieces: triHexMeshes.length,
    }));
    expect(enabled).toBe(false);
    // One held piece exists at startup, nothing spawned yet.
    expect(pieces).toBe(1);
  });

  test("left-click while unlocked does not shoot or spawn pieces", async ({
    page,
  }) => {
    const { before, after } = await clickProbe(page, 0, 12);
    // Pre-fix this grew by 12; post-fix it must be unchanged.
    expect(after.pieces).toBe(before.pieces);
  });

  test("right-click while unlocked does not rotate the held piece", async ({
    page,
  }) => {
    // Assert on quaternion.w (identity == 1), not Euler.z: rotateZ multiplies the
    // quaternion, and a click count summing to a multiple of 360deg would wrap
    // back to identity and hide the bug. 5 * 60deg = 300deg avoids that.
    const { before, after } = await clickProbe(page, 2, 5);
    // Pre-fix this rotated by 5 * 60deg (quaternion.w -> cos(150deg) ~= -0.866);
    // post-fix it must be unchanged (still identity, w == 1).
    expect(after.rotation).toBeCloseTo(before.rotation, 10);
  });
});

test("fired pieces keep their 60 Hz speed and stop while unlocked", async ({ page }) => {
  await bootGame(page);
  const distances = await page.evaluate(async () => {
    // Drive the real animation loop with known frame durations, regardless of
    // how fast the test machine can draw WebGL frames.
    let now = performance.now();
    performance.now = () => now;
    setPlaying(true);
    document.dispatchEvent(new MouseEvent("mousedown", { button: 0 }));
    const [shot] = triHexMeshes;
    const frame = async (ms: number) => {
      const z = shot.position.z;
      now += ms;
      await new Promise(requestAnimationFrame);
      return z - shot.position.z;
    };
    const normal = await frame(1000 / 60);
    const slow = await frame(1000 / 30);
    const fast = await frame(1000 / 120);
    setPlaying(false);
    const paused = await frame(500);
    now += 3000; // A background tab may deliver no frames at all.
    setPlaying(true);
    const resumed = await frame(1000 / 60);
    const stalled = await frame(1000);
    return { normal, slow, fast, paused, resumed, stalled, held: heldMesh.position.z };
  });

  expect(distances.normal).toBeCloseTo(1);
  expect(distances.slow).toBeCloseTo(2);
  expect(distances.fast).toBeCloseTo(0.5);
  expect(distances.paused).toBe(0);
  expect(distances.resumed).toBeCloseTo(1);
  expect(distances.stalled).toBeCloseTo(6);
  expect(distances.held).toBe(-20);
});
