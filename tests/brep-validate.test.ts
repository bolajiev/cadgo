import { describe, expect, it } from "vitest";
import {
  applyBrepParameters,
  parseBrepParameters,
  parameterRecord,
  validateBrepSource,
} from "../lib/brep/validate";
import { DEFAULT_BREP_SOURCE } from "../lib/brep/engine";

describe("build123d source validation", () => {
  it("accepts the parametric starter", () => {
    expect(validateBrepSource(DEFAULT_BREP_SOURCE).ok).toBe(true);
  });

  it("rejects shell and file access", () => {
    expect(validateBrepSource("import os\nos.system('id')\nshow_object(Box(1,1,1))").ok).toBe(false);
    expect(validateBrepSource("open('/etc/passwd')\nshow_object(Box(1,1,1))").ok).toBe(false);
    expect(validateBrepSource("__import__('os')\nshow_object(Box(1,1,1))").ok).toBe(false);
  });

  it("requires an output object", () => {
    expect(validateBrepSource("width = 20\nBox(width, width, width)").ok).toBe(false);
  });
});

describe("B-Rep parameters", () => {
  it("reads top-level numeric parameters and ranges", () => {
    const params = parseBrepParameters(DEFAULT_BREP_SOURCE);
    expect(params.map((param) => param.name)).toContain("width");
    expect(params.find((param) => param.name === "width")).toMatchObject({ value: 60, min: 30, max: 160 });
    expect(parameterRecord(params).thickness).toBe(6);
  });

  it("writes values back without touching comments", () => {
    const next = applyBrepParameters(DEFAULT_BREP_SOURCE, { width: 90, thickness: 8 });
    expect(next).toContain("width = 90  # [30:160]");
    expect(next).toContain("thickness = 8  # [2:20]");
    expect(parseBrepParameters(next).find((param) => param.name === "width")?.value).toBe(90);
  });
});
