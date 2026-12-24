import { expect, it } from "vitest";
import { fromUnits, toUnits } from "./amount";

it("converts without floating point", () => {
  expect(toUnits("1.5", 9)).toBe("1500000000");
  expect(toUnits("0,1", 9)).toBe("100000000");
  expect(toUnits("9007199.254740993", 12)).toBe("9007199254740993000");
  expect(fromUnits("1500000000", 9)).toBe("1.5");
  expect(fromUnits("5", 9)).toBe("0.000000005");
  expect(fromUnits("7", 0)).toBe("7");
});

it("refuses what is not an amount", () => {
  for (const text of ["", ".", "0", "-1", "1e3", "1.0000000001", "1 000", "99999999999999999999"]) {
    expect(toUnits(text, 9)).toBeNull();
  }
});
