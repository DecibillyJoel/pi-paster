import * as fc from "fast-check";
import { describe, expect, test } from "vite-plus/test";
import { baseMimeType } from "../src/clipboard.ts";

describe("baseMimeType properties", () => {
  test("is idempotent, lowercase, and drops parameters", () => {
    fc.assert(
      fc.property(fc.string(), (value) => {
        const once = baseMimeType(value);
        expect(baseMimeType(once)).toBe(once);
        expect(once).toBe(once.toLowerCase());
        expect(once.includes(";")).toBe(false);
        expect(once).toBe(once.trim());
      }),
    );
  });
});
