import { describe, expect, it } from "vitest";
import { LAYERS, centreLinePath, contourPath, glyphBox, layersKey, parseLayers } from "./glyphview.ts";

// Expected answers: the slice A contract on issue #96 and hand arithmetic. Inputs are small literal objects.
type Any = Parameters<typeof contourPath>[0];
const contour = (o: unknown) => o as Any;
const inst = (o: unknown) => o as Parameters<typeof centreLinePath>[0];
const ins = (bbox: { minX: number; minY: number; maxX: number; maxY: number }, advance: number) =>
  ({ instances: [], trims: [], attaches: [], diagnostics: [], bbox, advance, lsb: 0, rsb: 0, anchors: {} }) as unknown as Parameters<typeof glyphBox>[0];

describe("LAYERS", () => {
  it("lists the seven layers in order with ids, labels and defaults", () => {
    expect(LAYERS.map((l) => [l.id, l.label, l.on])).toEqual([
      ["outline", "Outline", true],
      ["skeleton", "Skeleton", true],
      ["knots", "Knots", true],
      ["handles", "Handles", false],
      ["ports", "Ports", false],
      ["guides", "Guides", true],
      ["diagnostics", "Diagnostics", true],
    ]);
  });
});

describe("contourPath", () => {
  it("writes M, L, C and Z with single spaces", () => {
    const c = contour({ id: "c", start: [0, 0], segments: [{ type: "line", to: [100, 0] }, { type: "line", to: [100, 50] }] });
    expect(contourPath(c)).toBe("M 0 0 L 100 0 L 100 50 Z");
  });
  it("writes curves with both control points", () => {
    const c = contour({ id: "c", start: [0, 0], segments: [{ type: "curve", c1: [10, 20], c2: [30, 40], to: [50, 0] }] });
    expect(contourPath(c)).toBe("M 0 0 C 10 20 30 40 50 0 Z");
  });
  it("rounds to 3 decimals and drops trailing zeros; integers stay as they are", () => {
    const c = contour({ id: "c", start: [0.5, 2.0], segments: [{ type: "curve", c1: [100, 50.5], c2: [50.1234, 3.14159], to: [2.5000001, -7.25] }] });
    expect(contourPath(c)).toBe("M 0.5 2 C 100 50.5 50.123 3.142 2.5 -7.25 Z");
  });
});

describe("centreLinePath", () => {
  it("is the polyline through the knots for an open stroke without handles", () => {
    const i = inst({ kind: "stroke", closed: false, knots: [{ at: [0, 0] }, { at: [100, 0] }, { at: [100, 50] }] });
    expect(centreLinePath(i)).toBe("M 0 0 L 100 0 L 100 50");
  });
  it("uses a curve when the previous handleOut and this handleIn both exist", () => {
    const i = inst({ kind: "stroke", closed: false, knots: [{ at: [0, 0], handleOut: [0, 50] }, { at: [100, 100], handleIn: [50, 100] }] });
    expect(centreLinePath(i)).toBe("M 0 0 C 0 50 50 100 100 100");
  });
  it("uses a line when only one of the two handles exists", () => {
    const i = inst({ kind: "stroke", closed: false, knots: [{ at: [0, 0], handleOut: [0, 50] }, { at: [100, 100] }] });
    expect(centreLinePath(i)).toBe("M 0 0 L 100 100");
  });
  it("closes back to the first knot and adds Z", () => {
    const i = inst({ kind: "stroke", closed: true, knots: [{ at: [0, 0] }, { at: [100, 0] }, { at: [100, 100] }] });
    expect(centreLinePath(i)).toBe("M 0 0 L 100 0 L 100 100 L 0 0 Z");
  });
  it("closes with a curve when the last handleOut and the first handleIn exist", () => {
    const i = inst({ kind: "stroke", closed: true, knots: [{ at: [0, 0], handleIn: [0, 50] }, { at: [100, 0] }, { at: [100, 100], handleOut: [50, 150] }] });
    expect(centreLinePath(i)).toBe("M 0 0 L 100 0 L 100 100 C 50 150 0 50 0 0 Z");
  });
  it("is empty for a shape", () => {
    expect(centreLinePath(inst({ kind: "shape", closed: true, knots: [] }))).toBe("");
  });
});

describe("glyphBox", () => {
  it("unions the bbox with (0,0) and (advance,0), then pads 100 by default", () => {
    // bbox x 50..450 y 0..700, advance 500: x 0..500, y 0..700; padded x -100, y -100, w 700, h 900
    expect(glyphBox(ins({ minX: 50, minY: 0, maxX: 450, maxY: 700 }, 500))).toEqual({ x: -100, y: -100, w: 700, h: 900 });
  });
  it("keeps a bbox that extends below the baseline", () => {
    // x 0..400 (advance 400 beats maxX 300), y -200..600; padded x -100, y -300, w 600, h 1000
    expect(glyphBox(ins({ minX: 100, minY: -200, maxX: 300, maxY: 600 }, 400))).toEqual({ x: -100, y: -300, w: 600, h: 1000 });
  });
  it("takes a custom pad", () => {
    expect(glyphBox(ins({ minX: 100, minY: -200, maxX: 300, maxY: 600 }, 400), 0)).toEqual({ x: 0, y: -200, w: 400, h: 800 });
    expect(glyphBox(ins({ minX: 100, minY: -200, maxX: 300, maxY: 600 }, 400), 10)).toEqual({ x: -10, y: -210, w: 420, h: 820 });
  });
});

describe("glyphBox: each side of the union", () => {
  it("reaches the baseline for a glyph floating above it", () => {
    // x 50..450 with advance 500 gives 0..500; y 400..700 plus (0,0) gives 0..700; padded: x -100, y -100, w 700, h 900
    expect(glyphBox(ins({ minX: 50, minY: 400, maxX: 450, maxY: 700 }, 500))).toEqual({ x: -100, y: -100, w: 700, h: 900 });
  });
  it("reaches the baseline for a glyph entirely below it", () => {
    // x 0..200 (advance 200), y -300..-100 plus 0 gives -300..0; padded: x -100, y -400, w 400, h 500
    expect(glyphBox(ins({ minX: 0, minY: -300, maxX: 200, maxY: -100 }, 200))).toEqual({ x: -100, y: -400, w: 400, h: 500 });
  });
  it("uses bbox maxX when the advance is smaller, and the origin when minX > 0", () => {
    // x 100..600 plus 0 and 300 gives 0..600, y 0..100; padded: x -100, y -100, w 800, h 300
    expect(glyphBox(ins({ minX: 100, minY: 0, maxX: 600, maxY: 100 }, 300))).toEqual({ x: -100, y: -100, w: 800, h: 300 });
  });
  it("extends left of the origin when the bbox does", () => {
    // x -80..300 (advance 300), y 0..100; padded: x -180, y -100, w 580, h 300
    expect(glyphBox(ins({ minX: -80, minY: 0, maxX: 200, maxY: 100 }, 300))).toEqual({ x: -180, y: -100, w: 580, h: 300 });
  });
});

describe("parseLayers", () => {
  const defaults = { outline: true, skeleton: true, knots: true, handles: false, ports: false, guides: true, diagnostics: true };
  it("gives the defaults for null and for bad JSON", () => {
    expect(parseLayers(null)).toEqual(defaults);
    expect(parseLayers("{nope")).toEqual(defaults);
    expect(parseLayers("[1,2]")).toEqual(defaults);
    expect(parseLayers("7")).toEqual(defaults);
  });
  it("overrides only the keys given", () => {
    expect(parseLayers('{"handles":true,"outline":false}')).toEqual({ ...defaults, handles: true, outline: false });
  });
  it("ignores wrong value types and unknown ids per key", () => {
    expect(parseLayers('{"handles":"yes","knots":0,"bogus":true,"ports":true}')).toEqual({ ...defaults, ports: true });
    expect(Object.keys(parseLayers('{"bogus":true}')).sort()).toEqual(Object.keys(defaults).sort());
  });
});

describe("layersKey", () => {
  it("prefixes the workspace", () => {
    expect(layersKey("C:/work/foundry")).toBe("typemason.layers:C:/work/foundry");
    expect(layersKey("")).toBe("typemason.layers:");
  });
});
