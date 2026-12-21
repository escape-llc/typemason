// Space (SPEC section 8): move an Outline to its left sidebearing, give it an advance, round to whole units.
// A glyph with `spacing` is shifted by dx = lsb - minX, where minX is the true left extreme of the outline (cubic
// extremes, never control points), and gets advance = lsb + width + rsb. A glyph with `advance` is not moved at all.
// Rounding happens once, at the end, half up, from the unrounded values; -0 is written as 0.
// Anchors may use `id.port.x|y|dir|width` of instances (the Skeleton's ports, glyph coordinates); they are shifted like the outline.
// Pure: no Node or DOM APIs.
import type { Diagnostic, Outline, Point, Segment, Skeleton, Spaced } from "./contracts.ts";
import { type Bound, assertBound } from "./bound.ts";
import { ParseFailure, error, nowhere, src, toExpr } from "./project.ts";
import { merge } from "./merge.ts";
import { resolve } from "./resolve.ts";
import { ExprError, type Value, evalTyped } from "./units.ts";

/** Round half up; -0 becomes 0. */
const round = (x: number): number => { const r = Math.floor(x + 0.5); return r === 0 ? 0 : r; };

/** Values of t in (0, 1) where the x of the cubic a, b, c, d has zero slope. */
export function criticalTs(a: number, b: number, c: number, d: number): number[] {
  // x'(t) / 3 = A t^2 + B t + C
  const A = -a + 3 * b - 3 * c + d, B = 2 * (a - 2 * b + c), C = b - a;
  const ts: number[] = [];
  if (Math.abs(A) < 1e-12) { if (Math.abs(B) > 1e-12) ts.push(-C / B); }
  else {
    const disc = B * B - 4 * A * C;
    if (disc >= 0) { const s = Math.sqrt(disc); ts.push((-B + s) / (2 * A), (-B - s) / (2 * A)); }
  }
  return ts.filter((t) => t > 0 && t < 1);
}

/** The true left and right extremes of every contour. */
function extent(o: Outline): { min: number; max: number } {
  let min = Infinity, max = -Infinity;
  const take = (v: number) => { if (v < min) min = v; if (v > max) max = v; };
  for (const c of o.contours) {
    let p: Point = c.start;
    take(p[0]);
    for (const s of c.segments) {
      take(s.to[0]);
      if (s.type === "curve") {
        const [a, b, cc, d] = [p[0], s.c1[0], s.c2[0], s.to[0]];
        for (const t of criticalTs(a, b, cc, d)) {
          const m = 1 - t;
          take(m * m * m * a + 3 * m * m * t * b + 3 * m * t * t * cc + t * t * t * d);
        }
      }
      p = s.to;
    }
  }
  return { min, max };
}

/** What space needs from place to evaluate port anchors: the instance ports and the ids that failed to place. */
export type AnchorPorts = Pick<Skeleton, "ports" | "failed">;

export function space(bound: Bound, outline: Outline, ports?: AnchorPorts): { spaced?: Spaced; diagnostics: Diagnostic[] } {
  const r = spaceDetailed(bound, outline, ports);
  return { ...(r.spaced ? { spaced: r.spaced } : {}), diagnostics: r.diagnostics };
}

/** Only the anchor problems of a glyph (used when place failed, so there is no outline to space). */
export function anchorDiagnostics(bound: Bound, glyph: string, master: string, ports: AnchorPorts): Diagnostic[] {
  return spaceDetailed(bound, { glyph, master, contours: [] }, ports, true).diagnostics;
}

/** space, also giving the shift dx and the anchors before that shift and before rounding (for inspection only). */
export function spaceDetailed(bound: Bound, outline: Outline, portsIn?: AnchorPorts, anchorsOnly = false): { spaced?: Spaced; dx: number; rawAnchors: Record<string, Point>; diagnostics: Diagnostic[] } {
  const b = assertBound(bound);
  const mg = merge(b, outline.glyph, outline.master);
  if (!mg.merged) return { dx: 0, rawAnchors: {}, diagnostics: anchorsOnly ? [] : mg.diagnostics };
  const rs = resolve(b, mg.merged);
  const diagnostics: Diagnostic[] = anchorsOnly ? [] : [...mg.diagnostics, ...rs.diagnostics];
  if (!rs.values) return { dx: 0, rawAnchors: {}, diagnostics };
  const portTable = portsIn?.ports ?? {};
  const failedIds = new Set(portsIn?.failed ?? []);
  const values = rs.values;
  const gdoc = b.docs[`Glyph/${mg.merged.structure}`];
  if (!gdoc) return { dx: 0, rawAnchors: {}, diagnostics: [...diagnostics, nowhere(`Glyph/${mg.merged.structure}`, "the Bound has no such Glyph")] };
  const name = outline.glyph;
  const fail = (path: string, message: string) => diagnostics.push(error(src(gdoc, path), message));

  const upm: Value = { v: b.upm, u: "length" };
  const get = (path: string): Value => {
    if (path === "upm") return upm;
    if (Object.hasOwn(values.params, path)) return values.params[path]!;
    if (Object.hasOwn(values.tokens, path)) return values.tokens[path]!;
    const parts = path.split(".");
    if (parts.length === 3) {
      const [id = "", port = "", field = ""] = parts;
      if (failedIds.has(id)) throw new ExprError(`instance "${id}" failed to place, so its ports cannot be used (see the problem reported for it)`);
      if (!Object.hasOwn(portTable, id)) throw new ExprError(`"${path}": there is no instance "${id}" in use before this glyph's anchors`);
      const insPorts = portTable[id]!;
      if (!Object.hasOwn(insPorts, port)) throw new ExprError(`"${path}": instance "${id}" has no port "${port}"`);
      const p = insPorts[port]!;
      if (field === "x") return { v: p.at[0], u: "length" };
      if (field === "y") return { v: p.at[1], u: "length" };
      if (field === "dir" || field === "width") {
        if (p[field] === undefined) throw new ExprError(`"${path}": port "${id}.${port}" has no ${field}`);
        return field === "dir" ? { v: p.dir!, u: "ratio" } : { v: p.width!, u: "length" };
      }
      throw new ExprError(`"${path}": a port has x, y, dir and width, not "${field}"`);
    }
    throw new ExprError(`unknown name "${path}"`);
  };
  let anchorCtx = "";
  const evalAt = (value: unknown, path: string): number | undefined => {
    try {
      const v = evalTyped(toExpr(value, gdoc, path).node, get);
      if (!Number.isFinite(v.v)) throw new ExprError("the result is not a finite number");
      return v.v;
    } catch (x) {
      if (x instanceof ExprError) { fail(path, `Glyph/${name}${anchorCtx} (${String(value)}): ${x.message}`); return undefined; }
      if (x instanceof ParseFailure) { diagnostics.push(x.diagnostic); return undefined; }
      throw x;
    }
  };

  // Anchors, unrounded.
  const anchors: Record<string, Point> = {};
  for (const [k, pair] of Object.entries<any>(gdoc.spec.anchors ?? {})) {
    const path = `spec.anchors.${k}`;
    if (!Array.isArray(pair) || pair.length !== 2) { fail(path, `Glyph/${name} anchor "${k}": expected a pair [x, y]`); continue; }
    anchorCtx = ` anchor "${k}" in master ${outline.master}`;
    const x = evalAt(pair[0], `${path}[0]`), y = evalAt(pair[1], `${path}[1]`);
    if (x !== undefined && y !== undefined) anchors[k] = [x, y];
  }
  anchorCtx = "";
  if (anchorsOnly) return { dx: 0, rawAnchors: anchors, diagnostics };

  const hasAdvance = gdoc.spec.advance !== undefined;
  let advance: number | undefined;
  let dx = 0;
  if (hasAdvance) {
    advance = evalAt(gdoc.spec.advance, "spec.advance");
  } else if (outline.contours.length === 0) {
    fail("spec.spacing", `Glyph/${name} has an empty outline and no advance, so its width is unknown. Expected an advance on the glyph`);
  } else if (!gdoc.spec.spacing) {
    fail("spec", `Glyph/${name} has neither spacing nor advance. Expected one of them`);
  } else {
    const side = (which: "left" | "right"): number | undefined => {
      const token = gdoc.spec.spacing[which];
      const v = values.sides[token];
      if (!v) { fail(`spec.spacing.${which}`, `Glyph/${name} spacing ${which}: "${token}" has no value in master ${outline.master}`); return undefined; }
      if (v.v < 0) { fail(`spec.spacing.${which}`, `Glyph/${name} spacing ${which}: side "${token}" is ${v.v} in master ${outline.master}. Expected a sidebearing of 0 or more`); return undefined; }
      return v.v;
    };
    const lsb = side("left"), rsb = side("right");
    if (lsb !== undefined && rsb !== undefined) {
      const e = extent(outline);
      dx = lsb - e.min;
      advance = lsb + (e.max - e.min) + rsb;
    }
  }

  if (diagnostics.some((d) => d.severity === "error") || advance === undefined) return { dx, rawAnchors: anchors, diagnostics };

  const mv = (p: Point): Point => [round(p[0] + dx), round(p[1])];
  const contours = outline.contours.map((c) => ({
    id: c.id,
    start: mv(c.start),
    segments: c.segments.map((s): Segment => s.type === "line"
      ? { type: "line", to: mv(s.to) }
      : { type: "curve", c1: mv(s.c1), c2: mv(s.c2), to: mv(s.to) }),
  }));
  const out: Record<string, Point> = {};
  for (const [k, p] of Object.entries(anchors)) out[k] = mv(p);
  return { dx, rawAnchors: anchors, spaced: { glyph: outline.glyph, master: outline.master, contours, advance: round(advance), anchors: out }, diagnostics };
}
