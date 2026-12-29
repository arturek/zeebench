import { describe, expect, it } from "vitest";
import { compileFormula, getFormulaError } from "./formula.ts";

describe("compileFormula", () => {
  it("evaluates variables and constants", () => {
    const f = compileFormula("a*2 + pi", ["a"]);
    expect(f.evaluate(new Float64Array([3]))).toBeCloseTo(6 + Math.PI, 12);
  });

  it("reports the provided variables in unknown-variable errors", () => {
    expect(() => compileFormula("zzz", ["a", "b"])).toThrow(/a, b/);
  });

  it("tracks used variables", () => {
    const f = compileFormula("a + sin(c)", ["a", "b", "c"]);
    expect([...f.usedVars].sort()).toEqual(["a", "c"]);
  });

  it("returns 0 for division and modulo by zero", () => {
    expect(compileFormula("1/a", ["a"]).evaluate(new Float64Array([0]))).toBe(0);
    expect(compileFormula("5%a", ["a"]).evaluate(new Float64Array([0]))).toBe(0);
  });

  it("getFormulaError returns null or a message", () => {
    expect(getFormulaError("sin(a)", ["a"])).toBeNull();
    expect(getFormulaError("sin(", ["a"])).toEqual(expect.any(String));
    expect(getFormulaError("", ["a"])).toEqual(expect.any(String));
  });
});
