import { defineConfig, devices } from "@playwright/test";

// The game is a static site with index.html at the repo root, so the webServer
// just serves the repo root. Headless Chromium provides WebGL via SwiftShader,
// which is enough for THREE.WebGLRenderer to construct and for init()/animate()
// to run; pointer lock is ungrantable headless (that is the state the input
// gating regression test deliberately exercises).
const PORT = 4507;

export default defineConfig({
  testDir: "./tests/playtest",
  // One page at a time. Each page software-renders WebGL (SwiftShader), and
  // several at once starve each other: measured at five workers, 2-6 of the 13
  // tests failed per run (the canvas never appeared within 30 s, or a frame
  // took long enough to trip a movement ceiling); at one worker, 0 of 13 in
  // every run. Serial costs about 9 s against 4 s for a lucky parallel run.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  // Local runs keep evidence a human can look at: an HTML report in
  // playwright-report/ (never auto-opened) and, under test-results/, a
  // screenshot per test plus a trace for any failure. CI is unchanged.
  reporter: process.env.CI ? "list" : [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: process.env.CI ? "on-first-retry" : "retain-on-failure",
    screenshot: process.env.CI ? "off" : "on",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `python3 -m http.server ${PORT}`,
    url: `http://localhost:${PORT}/index.html`,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
