import { expect, it } from "vitest";
import { decodeBase58, encodeBase58 } from "./base58";

it("round trips addresses, including leading zero bytes", () => {
  for (const text of ["11111111111111111111111111111111", "HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk"]) {
    const bytes = decodeBase58(text);
    expect(bytes).toHaveLength(32);
    expect(encodeBase58(bytes)).toBe(text);
  }
  expect(() => decodeBase58("0OIl")).toThrow();
});
