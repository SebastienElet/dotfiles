import { expect, test } from "bun:test";

test("CI routing negative witness", () => {
  expect(false).toBe(true);
});

const invalid: number = "ci-scope";
export { invalid };
