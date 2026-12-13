import { expect, test } from "vite-plus/test";

// Proves `vp test` finds and runs this suite. Issue #5 replaces it with the first probe test.
test("the test runner runs", () => {
  expect(true).toBe(true);
});
