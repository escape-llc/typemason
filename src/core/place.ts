// Place (SPEC section 5): evaluate and place the instances of one glyph in one master, in `use` order, into a Skeleton.
// Bind has settled names, references and units; what is left here depends on values (a line of no length, two
// attach targets on top of each other, a ring whose counter vanishes) and on port values of earlier instances.
// Order for one instance: evaluate, flip about the part's origin, rotate (and scale, for two attaches), translate.
// Numbers are never rounded here except directions: every `dir` in the output is rounded to 9 decimals and reduced
// to [0, 360). Pure: no Node or DOM APIs.
import type { Diagnostic, Knot, Point, Shape, Skeleton, Source, Stroke, Trim } from "./contracts.ts";
import { type Bound, assertBound, findIn } from "./bound.ts";
import { type Doc, ParseFailure, error, nowhere, src, toExpr } from "./project.ts";
import { merge } from "./merge.ts";
import { resolve } from "./resolve.ts";
import { ExprError, type Value, evalTyped } from "./units.ts";

const DEG = Math.PI / 180;
const NEAR = 1e-9;
const DEFAULT_TENSION = 0.55;

const round9 = (x: number): number => Math.round(x * 1e9) / 1e9;
/** Round to 9 decimals, then reduce to [0, 360), with -0 written as 0. */
function reduce(d: number): number {
  let r = round9(d) % 360;
  if (r < 0) r += 360;
  if (r >= 360) r = 0;
  return r === 0 ? 0 : r;
}

/** A failure already reported; whatever depends on it stays quiet. */
class Reported extends Error {}

interface Port { at: Point; dir?: number; width?: number }
/** One part, evaluated, in the part's own coordinates. */
interface Geo {
  kind: "line" | "curve" | "ring" | "shape";
  closed: boolean;
  knots: Knot[];
  points: Point[];
  tension: number;
  cut: "square" | "flat";
  ports: Map<string, Port>;
  /** The instance's `with` values (numbers, font units), for inspection only. */
  params?: Record<string, number>;
  /** One row per declared param, for inspection only. */
  paramRows?: ParamRow[];
  /** How the instance was attached, for inspection only. */
  attaches?: AttachInfo[];
}
/** One attach entry as placed: the similarity p' = T + m * (p - P0) maps the part origin to (dx, dy). */
export interface AttachInfo {
  ownPort: string; targetInstance: string; targetPort: string; join: "butt" | "smooth";
  transform: { dx: number; dy: number; angle: number; scale?: number };
}
/** One param of an instance's Part: its declared type, whether the glyph sets it, the text (the glyph's, else the Part's default) and its number in this master. */
export interface ParamRow { name: string; type: string; given: boolean; expr: string; value: number }
/** What place knows about one placed instance beyond the Skeleton: part drawn, resolved `with` values, ports, attaches. */
export interface PlacedInfo {
  id: string; part: string; params: Record<string, number>; paramRows: ParamRow[];
  ports: { name: string; at: Point; dir?: number; width?: number }[];
  attaches: AttachInfo[];
}
interface KnotValue { name?: string; at: Point; dir: number; width: number; tension?: number; in?: { turn?: number; scale?: number }; out?: { turn?: number; scale?: number } }
/** The in/out of a knot, only as given (SPEC 5: corner knots). */
const cornersOf = (k: { in?: { turn?: number; scale?: number }; out?: { turn?: number; scale?: number } }) =>
  ({ ...(k.in !== undefined ? { in: { ...k.in } } : {}), ...(k.out !== undefined ? { out: { ...k.out } } : {}) });

type Get = (path: string) => Value;

/** Evaluate `value` as the expression written at `path` of `doc`. */
function evalAt(doc: Doc, value: unknown, path: string, get: Get): number {
  let v: Value;
  try {
    v = evalTyped(toExpr(value, doc, path).node, get);
  } catch (x) {
    if (x instanceof ExprError) throw new ExprError(`${doc.kind}/${doc.metadata.name} ${path} (${String(value)}): ${x.message}`);
    if (x instanceof ParseFailure) throw new ExprError(x.message);
    throw x;
  }
  if (!Number.isFinite(v.v)) throw new ExprError(`${doc.kind}/${doc.metadata.name} ${path} (${String(value)}): the result is not a finite number`);
  return v.v;
}
function pairAt(doc: Doc, value: unknown, path: string, get: Get): Point {
  if (!Array.isArray(value) || value.length !== 2) throw new ExprError(`${doc.kind}/${doc.metadata.name} ${path}: expected a pair [x, y]`);
  return [evalAt(doc, value[0], `${path}[0]`, get), evalAt(doc, value[1], `${path}[1]`, get)];
}
function knotsAt(doc: Doc, value: unknown, path: string, get: Get): KnotValue[] {
  if (!Array.isArray(value)) throw new ExprError(`${doc.kind}/${doc.metadata.name} ${path}: expected a list of knots`);
  return value.map((k: any, i) => {
    const p = `${path}[${i}]`;
    const out: KnotValue = { at: pairAt(doc, k?.at, `${p}.at`, get), dir: evalAt(doc, k?.dir, `${p}.dir`, get), width: evalAt(doc, k?.width, `${p}.width`, get) };
    if (typeof k?.name === "string") out.name = k.name;
    if (k?.tension !== undefined) {
      const t = evalAt(doc, k.tension, `${p}.tension`, get);
      if (t < 0) throw new ExprError(`${doc.kind}/${doc.metadata.name} ${p}.tension: tension must not be below 0, got ${t}`);
      out.tension = t;
    }
    for (const which of ["in", "out"] as const) {
      const c = k?.[which];
      if (c === undefined) continue;
      const label = `${doc.kind}/${doc.metadata.name} ${p}.${which}${typeof k?.name === "string" ? ` (knot ${k.name})` : ""}`;
      const side: { turn?: number; scale?: number } = {};
      if (c.turn !== undefined) side.turn = Math.round(evalAt(doc, c.turn, `${p}.${which}.turn`, get) * 1e9) / 1e9 + 0;
      if (c.scale !== undefined) {
        const sc = evalAt(doc, c.scale, `${p}.${which}.scale`, get);
        if (sc < 0) throw new ExprError(`${label}: scale must not be below 0, got ${sc}. Expected 0 or more`);
        side.scale = sc;
      }
      out[which] = side;
    }
    return out;
  });
}

/** Complex product and a point mapped by a similarity: p' = T + m * (p - P0). */
const mapPoint = (p: Point, P0: Point, m: Point, T: Point): Point => {
  const dx = p[0] - P0[0], dy = p[1] - P0[1];
  return [T[0] + (m[0] * dx - m[1] * dy) + 0, T[1] + (m[0] * dy + m[1] * dx) + 0];
};

export function place(bound: Bound, glyph: string, master: string): { skeleton?: Skeleton; diagnostics: Diagnostic[] } {
  const r = placeDetailed(bound, glyph, master);
  if (r.diagnostics.some((d) => d.severity === "error")) return { diagnostics: r.diagnostics };
  return { skeleton: r.skeleton!, diagnostics: r.diagnostics };
}

/**
 * place, keeping what it can: the Skeleton of the instances that were placed (even when others failed) and the
 * per-instance facts (`info`). Same evaluation as `place`; `place` is this with the partial result dropped on error.
 */
export function placeDetailed(bound: Bound, glyph: string, master: string): { skeleton?: Skeleton; info: PlacedInfo[]; diagnostics: Diagnostic[]; scope?: Record<string, number> } {
  const info: PlacedInfo[] = [];
  const b = assertBound(bound);
  const find = findIn(b);
  const mg = merge(b, glyph, master);
  if (!mg.merged) return { info, diagnostics: mg.diagnostics };
  const merged = mg.merged;
  const rs = resolve(b, merged);
  const diagnostics: Diagnostic[] = [...mg.diagnostics, ...rs.diagnostics];
  if (!rs.values) return { info, diagnostics };
  const values = rs.values;
  const gdoc = find("Glyph", merged.structure);
  if (!gdoc) return { info, diagnostics: [...diagnostics, nowhere(`Glyph/${merged.structure}`, "the Bound has no such Glyph")] };

  const upm: Value = { v: b.upm, u: "length" };
  const placed = new Map<string, Map<string, Port>>();
  const failed = new Set<string>();
  const items: (Stroke | Shape)[] = [];

  /** Glyph scope: the glyph's params, tokens, upm, and the ports of earlier instances. */
  const glyphGet: Get = (path) => {
    if (path === "upm") return upm;
    if (Object.hasOwn(values.params, path)) return values.params[path]!;
    if (Object.hasOwn(values.tokens, path)) return values.tokens[path]!;
    const [id = "", port = "", field = "", ...more] = path.split(".");
    if (field && !more.length) {
      if (failed.has(id)) throw new Reported();
      const p = placed.get(id)?.get(port);
      if (p) {
        if (field === "x") return { v: p.at[0], u: "length" };
        if (field === "y") return { v: p.at[1], u: "length" };
        if (field === "dir" && p.dir !== undefined) return { v: p.dir, u: "ratio" };
        if (field === "width" && p.width !== undefined) return { v: p.width, u: "length" };
      }
    }
    throw new ExprError(`unknown name "${path}"`);
  };

  const uses: any[] = gdoc.spec.use ?? [];
  uses.forEach((u, index) => {
    const at = `spec.use[${index}]`;
    const source: Source = src(gdoc, at);
    const partName = merged.parts[u.part] ?? u.part;
    const label = `${u.id} (Part/${partName})`;
    try {
      const part = find("Part", partName);
      if (!part) throw new ExprError(`${u.id}: no Part "${partName}"`);
      const geo = build(part, u, `${at}.with`, gdoc, glyphGet, values.tokens, upm);
      const done = transform(geo, u, at, gdoc, glyphGet, placed, failed);
      items.push(emit(u.id, done, source, u.trim, gdoc, `${at}.trim`, glyphGet));
      const ports = new Map<string, Port>();
      for (const [n, p] of done.ports) ports.set(n, p);
      placed.set(u.id, ports);
      info.push({
        id: u.id, part: partName, params: done.params ?? {}, paramRows: done.paramRows ?? [],
        ports: [...ports].map(([name, p]) => ({ name, at: p.at, ...(p.dir !== undefined ? { dir: p.dir } : {}), ...(p.width !== undefined ? { width: p.width } : {}) })),
        attaches: done.attaches ?? [],
      });
    } catch (x) {
      failed.add(u.id);
      if (x instanceof Reported) return;
      if (x instanceof ExprError) { diagnostics.push(error(source, `${label}: ${x.message}`)); return; }
      throw x;
    }
  });

  const portsOut: Skeleton["ports"] = {};
  for (const [id, ps] of placed) {
    const o: Skeleton["ports"][string] = {};
    for (const [n, p] of ps) o[n] = { at: p.at, ...(p.dir !== undefined ? { dir: p.dir } : {}), ...(p.width !== undefined ? { width: p.width } : {}) };
    portsOut[id] = o;
  }
  // The glyph scope as plain numbers (tokens, then params, which win): what an editor needs to turn a drop into a ratio.
  const scope: Record<string, number> = {};
  for (const [k, v] of Object.entries(values.tokens)) scope[k] = v.v;
  for (const [k, v] of Object.entries(values.params)) scope[k] = v.v;
  return { skeleton: { glyph: merged.glyph, master: merged.master, items, ports: portsOut, failed: [...failed] }, info, diagnostics, scope };
}

/** Evaluate one instance's Part with the arguments given by the glyph. Part coordinates, no flip yet. */
function build(part: Doc, u: any, withPath: string, gdoc: Doc, glyphGet: Get, tokens: Record<string, Value>, upm: Value): Geo {
  const s = part.spec;
  const decl: Record<string, any> = s.params ?? {};
  // Arguments written in the glyph: numbers evaluated in glyph scope, knot lists too.
  const given = new Map<string, Value>();
  const givenKnots = new Map<string, KnotValue[]>();
  for (const [k, v] of Object.entries<unknown>(u.with ?? {})) {
    const path = `${withPath}.${k}`;
    if (decl[k]?.type === "knots") givenKnots.set(k, knotsAt(gdoc, v, path, glyphGet));
    else {
      let r: Value;
      try { r = evalTyped(toExpr(v, gdoc, path).node, glyphGet); }
      catch (x) {
        if (x instanceof ExprError) throw new ExprError(`${gdoc.kind}/${gdoc.metadata.name} ${path} (${String(v)}): ${x.message}`);
        if (x instanceof ParseFailure) throw new ExprError(x.message);
        throw x;
      }
      if (!Number.isFinite(r.v)) throw new ExprError(`${gdoc.kind}/${gdoc.metadata.name} ${path} (${String(v)}): the result is not a finite number`);
      given.set(k, r);
    }
  }
  const params: Record<string, number> = {};
  for (const [k, v] of given) params[k] = v.v;
  // Part scope: the part's params (given, or defaults in part scope), then tokens.
  const stack: string[] = [];
  const partGet: Get = (name) => {
    if (name === "upm") return upm;
    const hit = given.get(name);
    if (hit) return hit;
    if (Object.hasOwn(decl, name)) {
      if (decl[name].type === "knots") throw new ExprError(`param "${name}" is a list of knots and cannot be used in an expression`);
      if (decl[name].default === undefined) throw new ExprError(`param "${name}" needs a value`);
      const at = stack.indexOf(name);
      if (at >= 0) throw new ExprError(`cycle: ${[...stack.slice(at), name].join(" -> ")}`);
      stack.push(name);
      try {
        const n = evalAt(part, decl[name].default, `spec.params.${name}.default`, partGet);
        const v: Value = { v: n, u: decl[name].type === "length" ? "length" : "ratio" };
        given.set(name, v);
        return v;
      } finally { stack.pop(); }
    }
    if (Object.hasOwn(tokens, name)) return tokens[name]!;
    throw new ExprError(`unknown name "${name}"`);
  };
  const num = (v: unknown, path: string) => evalAt(part, v, path, partGet);
  const pair = (v: unknown, path: string) => pairAt(part, v, path, partGet);
  const tensionOf = (v: unknown, path: string): number => {
    if (v === undefined) return DEFAULT_TENSION;
    const t = num(v, path);
    if (t < 0) throw new ExprError(`${part.kind}/${part.metadata.name} ${path}: tension must not be below 0, got ${t}`);
    return t;
  };

  const geo: Geo = { kind: "line", closed: false, knots: [], points: [], tension: 0, cut: "square", ports: new Map(), params };
  if (s.line) {
    const from = pair(s.line.from, "spec.line.from"), to = pair(s.line.to, "spec.line.to");
    const width = num(s.line.width, "spec.line.width");
    if (width < 0) throw new ExprError(`${part.kind}/${part.metadata.name} spec.line.width: width must not be negative, got ${width}`);
    if (Math.hypot(to[0] - from[0], to[1] - from[1]) < NEAR) throw new ExprError(`the line of Part/${part.metadata.name} has from equal to to (${from[0]}, ${from[1]}), so it has no direction. Expected two different points`);
    const dir = Math.atan2(to[1] - from[1], to[0] - from[0]) / DEG;
    geo.kind = "line";
    geo.cut = s.line.cut === "flat" ? "flat" : "square";
    geo.knots = [{ at: from, dir, width }, { at: to, dir, width }];
    geo.ports.set("start", { at: from, dir, width });
    geo.ports.set("end", { at: to, dir, width });
  } else if (s.curve) {
    geo.kind = "curve";
    geo.tension = tensionOf(s.curve.tension, "spec.curve.tension");
    let list: KnotValue[];
    if (typeof s.curve.knots === "string") {
      const k = givenKnots.get(s.curve.knots);
      if (!k) throw new ExprError(`the knots param "${s.curve.knots}" has no value`);
      list = k;
    } else list = knotsAt(part, s.curve.knots, "spec.curve.knots", partGet);
    for (const k of list) if (k.width < 0) throw new ExprError(`a knot width must not be negative, got ${k.width}`);
    list.forEach((k, i) => {
      if ((k.in !== undefined || k.out !== undefined) && (i === 0 || i === list.length - 1))
        throw new ExprError(`knot ${k.name ?? `#${i + 1}`}: in/out on the ${i === 0 ? "first" : "last"} knot of an open stroke. Expected a corner knot to have a segment on both sides`);
    });
    geo.knots = list.map((k) => ({ ...(k.name !== undefined ? { name: k.name } : {}), at: k.at, dir: k.dir, width: k.width, ...(k.tension !== undefined ? { tension: k.tension } : {}), ...cornersOf(k) }));
    const first = geo.knots[0]!, last = geo.knots[geo.knots.length - 1]!;
    geo.ports.set("start", { at: first.at, dir: first.dir, width: first.width });
    geo.ports.set("end", { at: last.at, dir: last.dir, width: last.width });
    for (const k of geo.knots) if (k.name) geo.ports.set(k.name, { at: k.at, dir: k.dir, width: k.width });
  } else if (s.ring) {
    geo.kind = "ring";
    geo.closed = true;
    geo.tension = tensionOf(s.ring.tension, "spec.ring.tension");
    const width = num(s.ring.width, "spec.ring.width"), height = num(s.ring.height, "spec.ring.height");
    const side = num(s.ring.side, "spec.ring.side"), cap = num(s.ring.cap, "spec.ring.cap");
    if (side < 0 || cap < 0) throw new ExprError(`ring side and cap must not be negative, got side ${side}, cap ${cap}`);
    if (side * 2 >= width) throw new ExprError(`ring side * 2 must be less than ring width, or the counter vanishes (got side ${side}, width ${width})`);
    if (cap * 2 >= height) throw new ExprError(`ring cap * 2 must be less than ring height, or the counter vanishes (got cap ${cap}, height ${height})`);
    // top, left, bottom, right; counterclockwise; each centreline inset by half that knot's own width.
    geo.knots = [
      { at: [width / 2, height - cap / 2], dir: 180, width: cap },
      { at: [side / 2, height / 2], dir: 270, width: side },
      { at: [width / 2, cap / 2], dir: 0, width: cap },
      { at: [width - side / 2, height / 2], dir: 90, width: side },
    ];
  } else if (s.shape) {
    geo.kind = "shape";
    geo.points = (s.shape.points as unknown[]).map((p, i) => pair(p, `spec.shape.points[${i}]`));
  } else throw new ExprError(`Part/${part.metadata.name} has no line, curve, ring or shape`);

  // Declared ports replace automatic ones of the same name entirely.
  for (const [n, p] of Object.entries<any>(s.ports ?? {})) {
    const port: Port = { at: pair(p.at, `spec.ports.${n}.at`) };
    if (p.dir !== undefined) port.dir = num(p.dir, `spec.ports.${n}.dir`);
    if (p.width !== undefined) port.width = num(p.width, `spec.ports.${n}.width`);
    geo.ports.set(n, port);
  }
  // Inspection: one row per declared param (not knots), in the Part's declaration order. Defaults not used above are evaluated now.
  const rows: ParamRow[] = [];
  for (const [name, d] of Object.entries<any>(decl)) {
    if (d?.type === "knots") continue;
    const isGiven = u.with !== undefined && u.with !== null && Object.hasOwn(u.with, name);
    let value: number;
    try { value = partGet(name).v; } catch { continue; }
    const raw = isGiven ? u.with[name] : d.default;
    rows.push({ name, type: String(d.type), given: isGiven, expr: String(raw).trim(), value });
  }
  geo.paramRows = rows;
  return geo;
}

/** Flip, then rotate (and scale) and translate. Returns the part in glyph coordinates, directions reduced. */
function transform(geo: Geo, u: any, at: string, gdoc: Doc, glyphGet: Get, placed: Map<string, Map<string, Port>>, failedIds: Set<string>): Geo {
  const flip: string | undefined = u.flip;
  const fx = flip === "horizontal" || flip === "both", fy = flip === "vertical" || flip === "both";
  const fp = (p: Point): Point => [fx ? -p[0] : p[0], fy ? -p[1] : p[1]];
  const fd = (d: number): number => (flip === "horizontal" ? 180 - d : flip === "vertical" ? -d : flip === "both" ? d + 180 : d);
  const flipPort = (p: Port): Port => {
    const o: Port = { at: fp(p.at) };
    if (p.dir !== undefined) o.dir = fd(p.dir);
    if (p.width !== undefined) o.width = p.width;
    return o;
  };

  // A single-axis flip is a mirror: every turn changes sign; in and out keep their sides (SPEC 5).
  const mirror = flip === "horizontal" || flip === "vertical";
  const ft = (s: { turn?: number; scale?: number } | undefined) =>
    s === undefined ? undefined : { ...s, ...(s.turn !== undefined && mirror ? { turn: s.turn === 0 ? 0 : -s.turn } : {}) };
  let knots: Knot[] = geo.knots.map((k) => {
    const { in: i, out: o, ...rest } = k;
    return { ...rest, at: fp(k.at), dir: fd(k.dir), ...(i !== undefined ? { in: ft(i)! } : {}), ...(o !== undefined ? { out: ft(o)! } : {}) };
  });
  let points: Point[] = geo.points.map(fp);
  const single = flip === "horizontal" || flip === "vertical";
  if (single && geo.closed) knots = [knots[0]!, ...knots.slice(1).reverse()].map((k) => ({ ...k, dir: k.dir + 180 }));
  if (single && geo.kind === "shape") points = [points[0]!, ...points.slice(1).reverse()];
  const ports = new Map<string, Port>();
  for (const [n, p] of geo.ports) ports.set(n, flipPort(p));

  // The transform p' = T + m * (p - P0); `angle` turns every dir.
  let T: Point = [0, 0], P0: Point = [0, 0], m: Point = [1, 0], angle = 0;
  const attach = Object.entries<string>(u.attach ?? {});
  const target = (ref: string): Port => {
    const [id = "", port = ""] = ref.split(".");
    if (failedIds.has(id)) throw new Reported();
    const p = placed.get(id)?.get(port);
    if (!p) throw new ExprError(`attach target "${ref}" is not a port of an earlier instance`);
    return p;
  };
  const own = (name: string): Port => {
    const p = ports.get(name);
    if (!p) throw new ExprError(`has no port "${name}"`);
    return p;
  };
  if (u.at !== undefined) {
    T = pairAt(gdoc, u.at, `${at}.at`, glyphGet);
  } else if (attach.length === 1) {
    const [mine, ref] = attach[0]!;
    const op = own(mine), tp = target(ref);
    P0 = op.at; T = tp.at;
    if (u.join === "smooth") {
      if (op.dir === undefined || tp.dir === undefined) throw new ExprError(`a smooth join needs dir on both ports ("${mine}" and "${ref}")`);
      angle = tp.dir - op.dir;
      m = [Math.cos(angle * DEG), Math.sin(angle * DEG)];
    }
  } else if (attach.length === 2) {
    if (geo.kind === "ring" || geo.kind === "shape") throw new ExprError(`only lines and curves can attach at two ends, but this is a ${geo.kind}`);
    const [[n1, r1], [n2, r2]] = [attach[0]!, attach[1]!];
    const p1 = own(n1), p2 = own(n2), t1 = target(r1), t2 = target(r2);
    const dpx = p2.at[0] - p1.at[0], dpy = p2.at[1] - p1.at[1], dtx = t2.at[0] - t1.at[0], dty = t2.at[1] - t1.at[1];
    const lp = Math.hypot(dpx, dpy), lt = Math.hypot(dtx, dty);
    if (lp < NEAR) throw new ExprError(`its own ports "${n1}" and "${n2}" are less than 1e-9 apart, so they cannot be pinned to two targets`);
    if (lt < NEAR) throw new ExprError(`the targets of "${n1}" (${r1}) and "${n2}" (${r2}) are less than 1e-9 apart, so the part cannot be pinned to them`);
    // m = (t2 - t1) / (p2 - p1) as complex numbers: scale, rotation, no reflection.
    m = [(dtx * dpx + dty * dpy) / (lp * lp), (dty * dpx - dtx * dpy) / (lp * lp)];
    angle = Math.atan2(m[1], m[0]) / DEG;
    P0 = p1.at; T = t1.at;
  }
  const out: Geo = { ...geo, knots: [], points: [], ports: new Map() };
  if (u.at === undefined && attach.length > 0) {
    const [dx, dy] = mapPoint([0, 0], P0, m, T);
    const tf = { dx, dy, angle: reduce(angle), ...(attach.length === 2 ? { scale: Math.hypot(m[0], m[1]) } : {}) };
    out.attaches = attach.map(([mine, ref]) => {
      const [targetInstance = "", targetPort = ""] = ref.split(".");
      return { ownPort: mine, targetInstance, targetPort, join: u.join === "smooth" ? "smooth" : "butt", transform: tf };
    });
  }
  out.knots = knots.map((k) => ({ ...(k.name !== undefined ? { name: k.name } : {}), at: mapPoint(k.at, P0, m, T), dir: reduce(k.dir + angle), width: k.width, ...(k.tension !== undefined ? { tension: k.tension } : {}), ...cornersOf(k) }));
  out.points = points.map((p) => mapPoint(p, P0, m, T));
  for (const [n, p] of ports) {
    const o: Port = { at: mapPoint(p.at, P0, m, T) };
    if (p.dir !== undefined) o.dir = reduce(p.dir + angle);
    if (p.width !== undefined) o.width = p.width;
    out.ports.set(n, o);
  }
  return out;

}

function emit(id: string, geo: Geo, source: Source, trims: unknown, gdoc: Doc, trimPath: string, get: Get): Stroke | Shape {
  // Targets and geometry are checked in expand, where every placed item and the master are known.
  // A flat target (to: { x|y: length }) is evaluated here, in glyph scope, for this master.
  const trim = Array.isArray(trims) && trims.length
    ? trims.map((t: any, i: number): Trim => {
      const reach = {
        ...(t.reach === "line" || t.reach === "segment" ? { reach: t.reach as "line" | "segment" } : {}),
        ...(t.sides === "both" || t.sides === "left" || t.sides === "right" ? { sides: t.sides as "both" | "left" | "right" } : {}),
      };
      if (t.to !== null && typeof t.to === "object") {
        const axis = "x" in t.to ? "x" : "y";
        const at = evalAt(gdoc, t.to[axis], `${trimPath}[${i}].to.${axis}`, get);
        return { end: t.end, to: "", side: "left", ...reach, flat: { axis, at } };
      }
      const [to = "", side = ""] = String(t.to).split(".");
      return { end: t.end, to, side: side as "left" | "right", ...reach };
    })
    : undefined;
  if (geo.kind === "shape") return { kind: "shape", id, points: geo.points, source, ...(trim ? { trim } : {}) };
  return {
    kind: "stroke", id, closed: geo.closed, geometry: geo.kind === "line" ? "line" : "curve",
    knots: geo.knots, tension: geo.tension, cut: geo.cut, source, ...(trim ? { trim } : {}),
  };
}
