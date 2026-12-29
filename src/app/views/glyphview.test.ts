import { describe, expect, it } from "vitest";
import { LAYERS, centreLinePath, contourPath, glyphBox, glyphColors, layersKey, parseLayers, wheelHues } from "./glyphview.ts";

// Expected answers: the slice A contract on issue #96 and hand arithmetic. Inputs are small literal objects.
type Any = Parameters<typeof contourPath>[0];
const contour = (o: unknown) => o as Any;
const inst = (o: unknown) => o as Parameters<typeof centreLinePath>[0];
const ins = (bbox: { minX: number; minY: number; maxX: number; maxY: number }, advance: number) =>
  ({ instances: [], trims: [], attaches: [], diagnostics: [], bbox, advance, lsb: 0, rsb: 0, anchors: {} }) as unknown as Parameters<typeof glyphBox>[0];

describe("LAYERS", () => {
  it("lists the eight layers in order (contract point 3: labels after knots, default on) with ids, labels and defaults", () => {
    expect(LAYERS.map((l) => [l.id, l.label, l.on])).toEqual([
      ["outline", "Outline", true],
      ["skeleton", "Skeleton", true],
      ["knots", "Knots", true],
      ["labels", "Labels", true],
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
  const defaults = { outline: true, skeleton: true, knots: true, labels: true, handles: false, ports: false, guides: true, diagnostics: true };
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

// Colour wheel (amendment on #96). Exports: wheelHues(n): number[]; glyphColors(partCount) ->
// { guides: { baseline, left, advance, right }, handles, parts: { fill, stroke }[] }, every colour a string
// "hsl(H, S%, L%)" (H a number, integer or decimal, in [0,360)); a part's fill has the same H as its stroke and a higher L.
const hue = (c: string): number => {
  const m = /^hsl\(\s*(-?[\d.]+)\s*,\s*[\d.]+%\s*,\s*[\d.]+%\s*\)$/.exec(c);
  if (!m) throw new Error("not an hsl() string: " + c);
  return Number(m[1]);
};
const lightness = (c: string): number => Number(/,\s*([\d.]+)%\s*\)$/.exec(c)![1]);

describe("wheelHues", () => {
  it("is i * 360 / n: n=4 gives 0, 90, 180, 270", () => expect(wheelHues(4)).toEqual([0, 90, 180, 270]));
  it("n=8 gives steps of 45", () => expect(wheelHues(8)).toEqual([0, 45, 90, 135, 180, 225, 270, 315]));
  it("n=1 gives [0]; n=6 has first hue 0 and last 300", () => {
    expect(wheelHues(1)).toEqual([0]);
    const h = wheelHues(6);
    expect(h).toHaveLength(6);
    expect(h[0]).toBe(0);
    expect(h[5]).toBe(300);
  });
});

describe("glyphColors", () => {
  // #155: part k takes slot Math.round(k * N / P) of wheelHues(N), N = 11 + P; the other colours fill the remaining slots
  // in ascending order: baseline, left, advance, right, xheight, cap, ascender, descender, handles, locked, ports.
  const ids = ["baseline", "left", "advance", "right", "xheight", "cap", "ascender", "descender"] as const;
  const check = (P: number, partSlots: number[], guideSlots: number[], handles: number, locked: number, ports: number) => {
    const w = wheelHues(11 + P), c = glyphColors(P);
    expect(Object.keys(c.guides)).toEqual([...ids]);
    expect(c.parts.map((p) => hue(p.stroke))).toEqual(partSlots.map((s) => w[s]));
    expect(ids.map((g) => hue(c.guides[g]))).toEqual(guideSlots.map((s) => w[s]));
    expect(hue(c.handles)).toBe(w[handles]);
    expect(hue(c.locked)).toBe(w[locked]);
    expect(hue(c.ports)).toBe(w[ports]);
  };

  it("#155 P=1, N=12: the part takes slot 0, everything else slots 1..11 in order", () => {
    check(1, [0], [1, 2, 3, 4, 5, 6, 7, 8], 9, 10, 11);
  });

  it("#155 P=2, N=13: parts take slots 0 and 7 (round(6.5) = 7), the rest fill 1-6, 8-12", () => {
    check(2, [0, 7], [1, 2, 3, 4, 5, 6, 8, 9], 10, 11, 12);
    // Degrees by hand: 360 / 13 per slot.
    const c = glyphColors(2);
    expect(c.parts.map((p) => hue(p.stroke))).toEqual([0, (7 * 360) / 13]);
  });

  it("#155 P=3, N=14: parts take slots 0, 5, 9; guides 1,2,3,4,6,7,8,10; handles 11; locked 12; ports 13", () => {
    check(3, [0, 5, 9], [1, 2, 3, 4, 6, 7, 8, 10], 11, 12, 13);
  });

  it("#155 P=0 gives the 11 non-part colours on wheelHues(11) in order and no parts", () => {
    check(0, [], [0, 1, 2, 3, 4, 5, 6, 7], 8, 9, 10);
    expect(glyphColors(0).parts).toEqual([]);
  });

  it("#155 the gap between consecutive part hues, wrapping round, is at least floor(N / P) * 360 / N for P = 1..20", () => {
    for (let P = 1; P <= 20; P++) {
      const N = 11 + P;
      const hs = glyphColors(P).parts.map((p) => hue(p.stroke));
      expect(hs, "P=" + P).toHaveLength(P);
      const min = (Math.floor(N / P) * 360) / N;
      for (let k = 0; k < P; k++) {
        const next = k + 1 < P ? hs[k + 1] : hs[0] + 360;
        expect(next - hs[k], `P=${P} k=${k}`).toBeGreaterThanOrEqual(min - 1e-9);
      }
    }
  });

  it("#155 owner's complaint: with 2 parts the two part hues are more than 150 degrees apart", () => {
    const [a, b] = glyphColors(2).parts.map((p) => hue(p.stroke));
    expect(Math.abs(b - a)).toBeGreaterThan(150);
  });

  // Point 7 (#96 underlay/overlay): the fill is translucent, exactly hsla(<H>, 70%, 50%, 0.25), H the stroke's hue (was a lighter opaque tint).
  it("the fill is translucent hsla(H, 70%, 50%, 0.25) with the same hue as the stroke", () => {
    for (const p of glyphColors(4).parts) {
      expect(p.fill).toBe(`hsla(${hue(p.stroke)}, 70%, 50%, 0.25)`);
    }
  });

  it("no two slots share a hue, and the colour strings are all distinct, for P = 1, 3, 8, 20", () => {
    for (const P of [1, 3, 8, 20]) {
      const c = glyphColors(P);
      const strokes = [...Object.values(c.guides), c.handles, c.locked, c.ports, ...c.parts.map((p) => p.stroke)];
      expect(strokes).toHaveLength(11 + P);
      expect(new Set(strokes.map(hue)).size, "P=" + P).toBe(11 + P);
      expect(new Set(strokes).size).toBe(11 + P);
      expect(c.parts).toHaveLength(P);
    }
  });

  it("is deterministic", () => expect(glyphColors(6)).toEqual(glyphColors(6)));
});

// Contract point 4 (#96 metric guides): glyphBox also covers the metric lines present in ins.scope, before padding.
// Base box: bbox x 0..200, y 0..100, advance 640 -> x 0..640, y 0..100.
describe("glyphBox with metric lines in ins.scope", () => {
  const withScope = (scope: Record<string, number> | undefined) => ({ ...ins({ minX: 0, minY: 0, maxX: 200, maxY: 100 }, 640), ...(scope ? { scope } : {}) }) as Parameters<typeof glyphBox>[0];
  it("extends y to the lowest and highest present metric: descender -210 and ascender 730 give y -210..730 (pad 0)", () => {
    expect(glyphBox(withScope({ x_height: 500, cap_height: 700, ascender: 730, descender: -210 }), 0)).toEqual({ x: 0, y: -210, w: 640, h: 940 });
  });
  it("then pads: default pad 100 gives x -100, y -310, w 840, h 1140", () => {
    expect(glyphBox(withScope({ x_height: 500, cap_height: 700, ascender: 730, descender: -210 }))).toEqual({ x: -100, y: -310, w: 840, h: 1140 });
  });
  it("covers only the metrics present: x_height 500 alone gives y 0..500 (pad 0)", () => {
    expect(glyphBox(withScope({ x_height: 500 }), 0)).toEqual({ x: 0, y: 0, w: 640, h: 500 });
  });
  it("a metric inside the box changes nothing: x_height 50 with bbox maxY 100", () => {
    expect(glyphBox(withScope({ x_height: 50 }), 0)).toEqual({ x: 0, y: 0, w: 640, h: 100 });
  });
  it("ignores other scope names (stem, width, upm) even when large", () => {
    expect(glyphBox(withScope({ stem: 9000, width: 9000, upm: 9000 }), 0)).toEqual({ x: 0, y: 0, w: 640, h: 100 });
  });
  it("an absent scope or an empty one leaves the old result", () => {
    expect(glyphBox(withScope(undefined), 0)).toEqual({ x: 0, y: 0, w: 640, h: 100 });
    expect(glyphBox(withScope({}), 0)).toEqual({ x: 0, y: 0, w: 640, h: 100 });
  });
});

// Contract points 1, 2 and 5 (#96 underlay/overlay): soft guides hsl(H, 45%, 62%), bold overlay hsl(H, 90%, 36%), parts unchanged,
// labels from their own neutral palette (0% saturation, so no hue and no wheel slot).
const sat = (c: string): number => Number(/,\s*([\d.]+)%\s*,/.exec(c)![1]);
describe("glyphColors: underlay soft, overlay bold, labels neutral", () => {
  it("every guide is the soft style: saturation 45, lightness 62", () => {
    for (const g of Object.values(glyphColors(2).guides)) { expect(sat(g), g).toBe(45); expect(lightness(g), g).toBe(62); }
  });
  it("handles, locked and ports are the bold style: saturation 90, lightness 36", () => {
    const c = glyphColors(2);
    for (const k of [c.handles, c.locked, c.ports]) { expect(sat(k), k).toBe(90); expect(lightness(k), k).toBe(36); }
  });
  it("part strokes keep hsl(H, 70%, 40%); fills are hsla(H, 70%, 50%, 0.25) (point 7)", () => {
    for (const p of glyphColors(3).parts) { expect([sat(p.stroke), lightness(p.stroke)]).toEqual([70, 40]); expect(p.fill).toMatch(/^hsla\(\s*[\d.]+\s*,\s*70%\s*,\s*50%\s*,\s*0\.25\s*\)$/); }
  });
  it("labels are exactly the neutral palette: knot hsl(0, 0%, 8%), port hsl(0, 0%, 30%), whatever P is", () => {
    for (const P of [1, 3, 8]) expect(glyphColors(P).labels).toEqual({ knot: "hsl(0, 0%, 8%)", port: "hsl(0, 0%, 30%)" });
  });
  it("labels have no saturation, and are not among the wheel colours", () => {
    const c = glyphColors(4);
    expect(sat(c.labels.knot)).toBe(0);
    expect(sat(c.labels.port)).toBe(0);
    const wheel = [...Object.values(c.guides), c.handles, c.locked, c.ports, ...c.parts.map((p) => p.stroke)];
    expect(wheel).not.toContain(c.labels.knot);
    expect(wheel).not.toContain(c.labels.port);
  });
});
