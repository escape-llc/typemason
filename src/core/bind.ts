// Bind (SPEC section 2): the static pass between load and merge. It settles every name, reference, port, shadowing,
// cycle, `prev` and unit that does not depend on a number's value, so later stages never meet those problems.
// What it finds is reported with a file, line and column. A Font with no errors becomes a Bound: a deep-frozen
// copy of everything the Font reaches, and the only thing merge, resolve and explain will accept.
//
// Bind covers names, references, ports, shadowing, cycles, `prev`, `useGlyph`, filters, axes, and the units of
// tokens, params, sides and filter arguments. Units of `use[].with`, `at`, `anchors`, `advance`, Part geometry and
// port fields need the part scope that M2 defines; bind grows to cover them then.
import type { Diagnostic, Expr, Source } from "./contracts.ts";
import { type Bound, makeBound } from "./bound.ts";
import { type Doc, type Project, ParseFailure, docId, duplicates, error, nowhere, src, tidy, toExpr, warning } from "./project.ts";
import { type Chains, type Find, type MergeResult, matches, mergeCore } from "./merge.ts";
import { LENGTH_TOKENS, refsOf } from "./resolve.ts";
import { type Typed, accepts, typeNode } from "./units.ts";

class Sink {
  readonly items: Diagnostic[] = [];
  err(s: Source, message: string) { this.items.push(error(s, message)); }
  warn(s: Source, message: string) { this.items.push(warning(s, message)); }
  add(d: Diagnostic) { this.items.push(d); }
}

const keys = (o: object | undefined) => Object.keys(o ?? {});
const uniq = <T>(xs: T[]): T[] => [...new Set(xs)];
const quote = (xs: string[]) => xs.join(", ") || "(none)";

// ---------------------------------------------------------------- expressions in a document
/** Names mentioned by one expression. A syntax error is reported once, here. */
function refsIn(doc: Doc, value: unknown, path: string, sink: Sink): string[] {
  try { return uniq(refsOf(toExpr(value, doc, path).node)); }
  catch (x) { if (x instanceof ParseFailure) { sink.add(x.diagnostic); return []; } throw x; }
}
/** Call `cb` for every expression under `v`: strings and numbers, through arrays and objects. */
function walkExprs(v: unknown, path: string, cb: (v: string | number, path: string) => void): void {
  if (typeof v === "string" || typeof v === "number") cb(v, path);
  else if (Array.isArray(v)) v.forEach((x, i) => walkExprs(x, `${path}[${i}]`, cb));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) if (k !== "name" && k !== "cut") walkExprs(x, `${path}.${k}`, cb);
}
/** Every name in every expression under `v` must be known. */
function checkNames(doc: Doc, v: unknown, path: string, known: (name: string) => boolean, hint: string, sink: Sink): void {
  walkExprs(v, path, (value, at) => {
    for (const r of refsIn(doc, value, at, sink))
      if (!known(r)) sink.err(src(doc, at), `unknown name "${r}". Expected ${hint}`);
  });
}
const SHADOW = (n: string) => `param "${n}" hides the token of the same name. Expected a param name that no token uses (SPEC section 4)`;

// ---------------------------------------------------------------- units of tokens, params, sides, filter args
interface Want { unit: "length" | "ratio"; message: string }
type Resolver = (name: string, fail: (message: string) => void) => Typed;

/** Type each layer of one name on its own, lowest first, `prev` carrying the type below. Returns the top layer's type. */
function typeLayers(chain: Expr[], resolve: Resolver, want: Want | undefined, sink: Sink | undefined): Typed {
  let prev: Typed = "bad";
  for (const layer of chain) {
    const below = layer.source.below;
    const fail = (message: string) => {
      let text = message;
      if (layer.source.usesPrev && below && prev !== "bad") {
        const from: string[] = [];
        for (let s: Source | undefined = below; s; s = s.below) from.unshift(`${s.doc} ${s.path}`);
        text += `. Here prev is a ${prev}, from ${from.join(" -> ")}`;
      }
      sink?.err(layer.source, text);
    };
    let t = typeNode(layer.node, (name) => (name === "prev" ? prev : resolve(name, fail)), fail);
    if (want && t !== "bad" && !accepts(want.unit, t)) { fail(want.message); t = "bad"; }
    prev = t;
  }
  return prev;
}

/** The final type of every name in a table of layers, following references in any order. Cycles print their path. */
class TableTyper {
  private memo = new Map<string, Typed>();
  private stack: string[] = [];
  constructor(
    private table: Record<string, Expr[]>, private broken: (name: string) => boolean,
    private wantOf: (name: string) => Want | undefined, private sink: Sink | undefined, private hint: string,
  ) {}
  resolve: Resolver = (name, fail) => {
    if (name === "upm") return "length";
    if (!Object.hasOwn(this.table, name)) { fail(`unknown name "${name}". Expected ${this.hint}`); return "bad"; }
    const hit = this.memo.get(name);
    if (hit !== undefined) return hit;
    const at = this.stack.indexOf(name);
    if (at >= 0) { fail(`cycle: ${[...this.stack.slice(at), name].join(" → ")}`); return "bad"; }
    this.stack.push(name);
    let t: Typed;
    try { t = this.broken(name) ? "bad" : typeLayers(this.table[name]!, this.resolve, this.wantOf(name), this.sink); }
    finally { this.stack.pop(); }
    this.memo.set(name, t);
    return t;
  };
  all() { for (const k of Object.keys(this.table)) this.resolve(k, () => {}); }
}

const lengthWanted = (what: string): Want => ({ unit: "length", message: `${what} must be a length, but this is a ratio` });
const FILTER_HINT = "a token, a param of this glyph, or upm";

function typeMerged(r: MergeResult, find: Find, sink: Sink): void {
  const { chains, merged } = r;
  for (const [n, chain] of Object.entries(chains.params))
    if (Object.hasOwn(chains.tokens, n)) sink.err(chain[0]!.source, SHADOW(n));
  const scope: Record<string, Expr[]> = { ...chains.tokens, ...chains.params };   // params win, then tokens
  const S = new TableTyper(
    scope,
    (k) => chains.broken.has(Object.hasOwn(chains.params, k) ? `params.${k}` : `tokens.${k}`),
    (k) => (!Object.hasOwn(chains.params, k) && LENGTH_TOKENS.includes(k) ? lengthWanted(`token "${k}"`) : undefined),
    sink, FILTER_HINT);
  S.all();
  // Sides see tokens only. Token problems are already reported above, so this typer stays quiet about them.
  const T = new TableTyper(chains.tokens, (k) => chains.broken.has(`tokens.${k}`), () => undefined, undefined, "a token or upm");
  for (const [n, chain] of Object.entries(chains.sides))
    if (!chains.broken.has(`sides.${n}`)) typeLayers(chain, T.resolve, lengthWanted(`side "${n}"`), sink);
  for (const f of merged.filters) {
    const def = find("Filter", f.use);
    for (const [k, chain] of Object.entries(chains.filters[f.name] ?? {})) {
      if (chains.broken.has(`filters.${f.name}.${k}`)) continue;
      const type = def?.spec.params?.[k]?.type;
      const want: Want | undefined = type === "length" ? lengthWanted(`filter "${f.name}" param "${k}"`)
        : type === "ratio" || type === "angle" || type === "seed" ? { unit: "ratio", message: `filter "${f.name}" param "${k}" must be a ratio, but this is a length` } : undefined;
      typeLayers(chain, S.resolve, want, sink);
    }
  }
}

// ---------------------------------------------------------------- Parts and Filters
/** A part's ports and whether each has a direction: the declared ones, plus start, end and named knots. */
function portsOf(part: Doc, args: any): Map<string, boolean> {
  const s = part.spec, out = new Map<string, boolean>();
  if (s.line) { out.set("start", true); out.set("end", true); }
  if (s.curve) {
    out.set("start", true); out.set("end", true);
    const knots = typeof s.curve.knots === "string" ? args?.[s.curve.knots] : s.curve.knots;
    for (const k of Array.isArray(knots) ? knots : []) if (k?.name) out.set(k.name, true);
  }
  for (const [n, p] of Object.entries<any>(s.ports ?? {})) out.set(n, p.dir !== undefined);   // declared ports win
  return out;
}

function checkPart(p: Doc, tokens: Set<string>, sink: Sink): void {
  const s = p.spec, params = keys(s.params);
  for (const k of params) if (tokens.has(k)) sink.err(src(p, `spec.params.${k}`), SHADOW(k));
  const kn = s.curve?.knots;
  if (typeof kn === "string" && s.params?.[kn]?.type !== "knots") sink.err(src(p, "spec.curve.knots"), `curve.knots: "${kn}" is not a knots param. Expected the name of a param of type knots`);
  const known = (r: string) => r === "upm" || tokens.has(r) || params.includes(r);
  const hint = "a param of this part, a token, or upm";
  for (const [k, v] of Object.entries<any>(s.params ?? {})) if (v.default !== undefined) checkNames(p, v.default, `spec.params.${k}.default`, known, hint, sink);
  for (const key of ["line", "curve", "ring", "shape", "ports"]) if (s[key] !== undefined) checkNames(p, s[key], `spec.${key}`, known, hint, sink);
}
function checkFilter(f: Doc, tokens: Set<string>, sink: Sink): void {
  for (const k of keys(f.spec.params)) if (tokens.has(k)) sink.err(src(f, `spec.params.${k}`), SHADOW(k));
  for (const [k, v] of Object.entries<any>(f.spec.params ?? {})) if (v.default !== undefined)
    checkNames(f, v.default, `spec.params.${k}.default`, (r) => r === "upm" || tokens.has(r), "a token or upm", sink);
}

// ---------------------------------------------------------------- Glyphs
/**
 * References and names in a Glyph's structure. `partOf` says which Part each role is drawn with (a Flavor may swap it);
 * `names` are the tokens and params in scope; `sides` are the spacing classes some layer defines.
 */
function checkGlyph(find: Find, g: Doc, partOf: (role: string) => string, names: Set<string>, sides: Set<string>, sink: Sink): void {
  const s = g.spec;
  const ports = new Map<string, Map<string, boolean> | undefined>();   // undefined: the Part is missing, say no more
  const visible = new Set<string>();
  const known = (r: string) => names.has(r) || visible.has(r);
  const hint = "a token, a param of this glyph, upm, or the x, y, dir or width of a port of an earlier instance";
  for (const [i, u] of (s.use ?? []).entries()) {
    const at = `spec.use[${i}]`;
    const partName = partOf(u.part);
    const label = `${u.id}: ${partName}${partName === u.part ? "" : ` (swapped in for ${u.part}, SPEC section 3)`}`;
    if (ports.has(u.id)) sink.err(src(g, `${at}.id`), `uses the id "${u.id}" twice. Expected each instance to have its own id`);
    const part = find("Part", partName);
    if (!part) {
      sink.err(src(g, `${at}.part`), `refers to missing Part/${partName}`);
      if (!ports.has(u.id)) ports.set(u.id, undefined);
      checkNames(g, u.with, `${at}.with`, known, hint, sink);
      checkNames(g, u.at, `${at}.at`, known, hint, sink);
      continue;
    }
    const own = portsOf(part, u.with);
    for (const k of Object.keys(u.with ?? {})) if (!part.spec.params?.[k]) sink.err(src(g, `${at}.with.${k}`), `${label} has no param "${k}". Expected one of: ${quote(keys(part.spec.params))}`);
    for (const [k, p] of Object.entries<any>(part.spec.params ?? {})) {
      const given = u.with?.[k];
      if (given === undefined && p.default === undefined) sink.err(src(g, at), `${label} needs "${k}"`);
      if (given !== undefined && Array.isArray(given) !== (p.type === "knots")) sink.err(src(g, `${at}.with.${k}`), `${u.id}.${k}: expected ${p.type}`);
    }
    const attach = Object.entries<string>(u.attach ?? {});
    for (const [mine, target] of attach) {
      const where = src(g, `${at}.attach.${mine}`);
      if (!own.has(mine)) sink.err(where, `${label} has no port "${mine}". Expected one of: ${quote([...own.keys()])}`);
      const [id = "", port = ""] = target.split(".");
      if (!ports.has(id)) sink.err(where, `"${id}" must be defined earlier than ${u.id}`);
      else if (ports.get(id) && !ports.get(id)!.has(port)) sink.err(where, `"${id}" has no port "${port}". Expected one of: ${quote([...ports.get(id)!.keys()])}`);
    }
    if (attach.length === 2 && !(part.spec.line || part.spec.curve)) sink.err(src(g, `${at}.attach`), `${label}: only lines and curves can attach at two ends`);
    if (u.join === "smooth" && attach.length === 1) {
      const [mine, target] = attach[0]!, [id = "", port = ""] = target.split(".");
      if (own.has(mine) && own.get(mine) === false) sink.err(src(g, `${at}.join`), `a smooth join needs dir on both ports, but port "${mine}" of ${partName} has no dir`);
      if (ports.get(id)?.get(port) === false) sink.err(src(g, `${at}.join`), `a smooth join needs dir on both ports, but port "${port}" of ${id} has no dir`);
    }
    checkNames(g, u.with, `${at}.with`, known, hint, sink);
    checkNames(g, u.at, `${at}.at`, known, hint, sink);
    if (!ports.has(u.id)) ports.set(u.id, own);
    for (const p of own.keys()) for (const f of ["x", "y", "dir", "width"]) visible.add(`${u.id}.${p}.${f}`);
  }
  checkNames(g, s.anchors, "spec.anchors", known, hint, sink);
  checkNames(g, s.advance, "spec.advance", known, hint, sink);
  for (const [k, side] of Object.entries<string>(s.spacing ?? {}))
    if (!sides.has(side)) sink.err(src(g, `spec.spacing.${k}`), `no flavor defines the side "${side}". Expected one of: ${quote([...sides])}`);
}

// ---------------------------------------------------------------- Flavors
/** References inside a Flavor that need no stack to check. */
function checkFlavor(find: Find, f: Doc, sink: Sink): void {
  for (const [role, to] of Object.entries<string>(f.spec.parts ?? {})) {
    if (!find("Part", role)) sink.err(src(f, `spec.parts.${role}`), `refers to missing Part/${role}, the role being swapped. Expected the name of a Part`);
    if (!find("Part", to)) sink.err(src(f, `spec.parts.${role}`), `refers to missing Part/${to}`);
  }
  for (const [i, r] of (f.spec.rules ?? []).entries())
    if (r.useGlyph && !find("Glyph", r.useGlyph)) sink.err(src(f, `spec.rules[${i}].useGlyph`), `refers to missing Glyph/${r.useGlyph}`);
  for (const [i, x] of (f.spec.filters ?? []).entries()) {
    if (!x.use) continue;
    const def = find("Filter", x.use);
    if (!def) { sink.err(src(f, `spec.filters[${i}].use`), `refers to missing Filter/${x.use}`); continue; }
    for (const k of Object.keys(x.with ?? {}))
      if (!def.spec.params?.[k]) sink.err(src(f, `spec.filters[${i}].with.${k}`), `filter "${x.name}": ${x.use} has no param "${k}". Expected one of: ${quote(keys(def.spec.params))}`);
    for (const [k, p] of Object.entries<any>(def.spec.params ?? {}))
      if (p.default === undefined && x.with?.[k] === undefined) sink.err(src(f, `spec.filters[${i}]`), `filter "${x.name}": ${x.use} needs "${k}"`);
  }
}

// ---------------------------------------------------------------- what a Font reaches
interface Reach { flavors: Doc[]; glyphs: Doc[]; parts: Doc[]; filters: Doc[] }
function reachOf(find: Find, font: Doc): Reach {
  const flavors = uniq([...font.spec.layers, ...font.spec.masters.flatMap((m: any) => m.layers)]
    .map((n: string) => find("Flavor", n)).filter((d): d is Doc => !!d));
  const glyphs: Doc[] = [], parts: Doc[] = [], filters: Doc[] = [];
  const seen = new Set<string>();
  const queue: string[] = [...font.spec.glyphs];
  for (const f of flavors) for (const r of f.spec.rules ?? []) if (r.useGlyph) queue.push(r.useGlyph);
  const addPart = (n: string) => { const p = find("Part", n); if (p && !parts.includes(p)) parts.push(p); };
  for (const n of queue) {
    if (seen.has(n)) continue;
    seen.add(n);
    const g = find("Glyph", n);
    if (!g) continue;
    glyphs.push(g);
    for (const u of g.spec.use ?? []) addPart(u.part);
  }
  for (const f of flavors) {
    for (const [role, to] of Object.entries<string>(f.spec.parts ?? {})) { addPart(role); addPart(to); }
    for (const x of f.spec.filters ?? []) if (x.use) { const d = find("Filter", x.use); if (d && !filters.includes(d)) filters.push(d); }
  }
  return { flavors, glyphs, parts, filters };
}

const tokenNamesOf = (flavors: Doc[]) => new Set(flavors.flatMap((f) => [...keys(f.spec.tokens), ...(f.spec.rules ?? []).flatMap((r: any) => keys(r.tokens))]));
const sideNamesOf = (flavors: Doc[]) => new Set(flavors.flatMap((f) => keys(f.spec.sides)));

/**
 * Documents the merge pass did not visit (never used, or reached only by a swap) still get their names and
 * references checked, against every token any of the given Flavors defines.
 */
function checkLoose(find: Find, docs: Doc[], flavors: Doc[], glyphs: Doc[], sink: Sink): void {
  const tokens = tokenNamesOf(flavors), sides = sideNamesOf(flavors);
  for (const d of docs) {
    if (d.kind === "Part") checkPart(d, tokens, sink);
    else if (d.kind === "Filter") checkFilter(d, tokens, sink);
    else if (d.kind === "Glyph") {
      const params = keys(d.spec.params);
      for (const k of params) if (tokens.has(k)) sink.err(src(d, `spec.params.${k}`), SHADOW(k));
      checkNames(d, d.spec.params, "spec.params", (r) => r === "upm" || tokens.has(r) || params.includes(r), FILTER_HINT, sink);
      checkGlyph(find, d, (r) => r, new Set(["upm", ...tokens, ...params]), sides, sink);
    } else if (d.kind === "Flavor") {
      checkFlavor(find, d, sink);
      const known = (r: string) => r === "upm" || r === "prev" || tokens.has(r);
      const hint = "a token, prev, or upm";
      checkNames(d, d.spec.tokens, "spec.tokens", known, hint, sink);
      checkNames(d, d.spec.sides, "spec.sides", known, hint, sink);
      for (const [i, x] of (d.spec.filters ?? []).entries()) checkNames(d, x.with, `spec.filters[${i}].with`, known, hint, sink);
      for (const [i, r] of (d.spec.rules ?? []).entries()) {
        const hit = glyphs.filter((g) => matches(r.selector, g));
        if (!hit.length) sink.err(src(d, `spec.rules[${i}].selector`), `rules[${i}] matches no glyphs. Expected a selector that picks at least one Glyph`);
        for (const g of hit) for (const k of Object.keys(r.params ?? {}))
          if (!(k in (g.spec.params ?? {}))) sink.err(src(d, `spec.rules[${i}].params.${k}`), `rules[${i}] sets "${k}", which Glyph/${g.metadata.name} does not expose. Expected one of: ${quote(keys(g.spec.params))}`);
        checkNames(d, r.tokens, `spec.rules[${i}].tokens`, known, hint, sink);
        const own = new Set(hit.flatMap((g) => keys(g.spec.params)));
        checkNames(d, r.params, `spec.rules[${i}].params`, (n) => known(n) || own.has(n), hint, sink);
      }
    }
  }
}

// ---------------------------------------------------------------- the Font itself
function checkFont(find: Find, font: Doc, sink: Sink): void {
  const s = font.spec;
  const layerNames: [string, string][] = [
    ...s.layers.map((n: string, i: number): [string, string] => [n, `spec.layers[${i}]`]),
    ...s.masters.flatMap((m: any, mi: number) => m.layers.map((n: string, i: number): [string, string] => [n, `spec.masters[${mi}].layers[${i}]`])),
  ];
  for (const [n, path] of layerNames) if (!find("Flavor", n)) sink.err(src(font, path), `refers to missing Flavor/${n}`);
  s.masters.forEach((m: any, mi: number) => m.layers.forEach((n: string, i: number) => {
    if (find("Flavor", n)?.spec.type === "Style")
      sink.err(src(font, `spec.masters[${mi}].layers[${i}]`), `master ${m.name} uses Style flavor "${n}"; masters may only use Tuning flavors`);
  }));
  s.glyphs.forEach((n: string, i: number) => { if (!find("Glyph", n)) sink.err(src(font, `spec.glyphs[${i}]`), `refers to missing Glyph/${n}`); });
  if (s.glyphs[0] !== ".notdef") sink.err(src(font, "spec.glyphs"), 'glyphs must start with .notdef. Expected ".notdef" first in the list');
  const used = new Map<string, string>();
  s.glyphs.forEach((n: string, i: number) => {
    for (const u of find("Glyph", n)?.spec.unicodes ?? []) {
      if (used.has(u)) sink.err(src(font, `spec.glyphs[${i}]`), `${u} is claimed by both ${used.get(u)} and ${n}. Expected each code point in one glyph`);
      used.set(u, n);
    }
  });
  const axes = new Map<string, any>((s.axes ?? []).map((a: any) => [a.tag, a]));
  s.axes?.forEach((a: any, i: number) => { if (!(a.min <= a.default && a.default <= a.max)) sink.err(src(font, `spec.axes[${i}]`), `axis ${a.tag} needs min <= default <= max`); });
  const place = (what: string, base: string, loc: Record<string, number> | undefined) => {
    const at = loc ? `${base}.location` : base;
    for (const t of axes.keys()) if (!loc || !(t in loc)) sink.err(src(font, at), `${what} has no ${t} location. Expected a value for every axis`);
    for (const [t, v] of Object.entries(loc ?? {})) {
      const a = axes.get(t);
      if (!a) sink.err(src(font, `${at}.${t}`), `${what} uses undeclared axis ${t}. Expected one of: ${quote([...axes.keys()])}`);
      else if (v < a.min || v > a.max) sink.err(src(font, `${at}.${t}`), `${what} is outside the ${t} range. Expected ${a.min} to ${a.max}, got ${v}`);
    }
  };
  s.masters.forEach((m: any, i: number) => place(`master ${m.name}`, `spec.masters[${i}]`, m.location));
  s.instances?.forEach((x: any, i: number) => place(`instance ${x.name}`, `spec.instances[${i}]`, x.location));
  const dm = s.masters.find((m: any) => m.name === s.defaultMaster);
  if (!dm) sink.err(src(font, "spec.defaultMaster"), `has no master named "${s.defaultMaster}". Expected one of: ${quote(s.masters.map((m: any) => m.name))}`);
  else for (const a of axes.values()) if (dm.location?.[a.tag] !== a.default)
    sink.err(src(font, "spec.defaultMaster"), `defaultMaster must sit at the ${a.tag} default. Expected ${a.tag} ${a.default}, got ${dm.location?.[a.tag]}`);
}

// ---------------------------------------------------------------- bind
const finder = (p: Project): Find => (kind, name) => p.index.get(`${kind}/${name}`);
const fontsOf = (p: Project) => p.docs.filter((d) => d.kind === "Font");

function bindFont(project: Project, font: Doc, sink: Sink): Reach {
  const find = finder(project);
  const s = font.spec;
  checkFont(find, font, sink);
  const reach = reachOf(find, font);
  for (const f of reach.flavors) checkFlavor(find, f, sink);
  const visited = new Set<Doc>();
  const fontGlyphs = s.glyphs.map((n: string) => find("Glyph", n)).filter((g: Doc | undefined): g is Doc => !!g);

  for (const master of s.masters) for (const g of fontGlyphs) {
    const out: Diagnostic[] = [];
    const r = mergeCore(find, font, g.metadata.name, master.name, out);
    out.forEach((d) => sink.add(d));
    if (!r) continue;
    typeMerged(r, find, sink);
    const m = r.merged, tokens = new Set(keys(m.tokens));
    for (const t of LENGTH_TOKENS) if (!tokens.has(t) && !(t in m.params))
      sink.err(src(font, "spec.layers"), `layers never define the token "${t}". Expected a token with this name in a Flavor of the Font's layers`);
    const partOf = (role: string) => m.parts[role] ?? role;
    checkGlyph(find, r.structure, partOf, new Set(["upm", ...tokens, ...keys(m.params)]), new Set(keys(m.sides)), sink);
    visited.add(r.structure);
    for (const u of r.structure.spec.use ?? []) {
      const p = find("Part", partOf(u.part));
      if (p) { checkPart(p, tokens, sink); visited.add(p); }
    }
    for (const f of m.filters) { const d = find("Filter", f.use); if (d) { checkFilter(d, tokens, sink); visited.add(d); } }
  }

  for (const f of reach.flavors) (f.spec.rules ?? []).forEach((r: any, i: number) => {
    if (!fontGlyphs.some((g: Doc) => matches(r.selector, g)))
      sink.err(src(f, `spec.rules[${i}].selector`), `rules[${i}] matches no glyphs in Font/${font.metadata.name}. Expected a selector that picks at least one of its Glyphs`);
  });

  const left = [...reach.glyphs, ...reach.parts, ...reach.filters].filter((d) => !visited.has(d));
  checkLoose(find, left, reach.flavors, fontGlyphs, sink);
  return reach;
}

/** Unused Parts and Flavors, across every Font of the project. */
function warnUnused(project: Project, sink: Sink): void {
  const find = finder(project);
  const reaches = fontsOf(project).map((f) => reachOf(find, f));
  const parts = new Set(reaches.flatMap((r) => r.parts)), flavors = new Set(reaches.flatMap((r) => r.flavors));
  for (const d of project.docs) {
    if (project.index.get(docId(d)) !== d) continue;   // a duplicate has its own error
    if (d.kind === "Part" && !parts.has(d)) sink.warn(src(d, "metadata.name"), `Part "${d.metadata.name}" is not used by any Glyph of any Font`);
    if (d.kind === "Flavor" && !flavors.has(d)) sink.warn(src(d, "metadata.name"), `Flavor "${d.metadata.name}" is in no Font's layers`);
  }
}

/** Bind one Font and everything it reaches. A Bound exists exactly when there are no errors (warnings are fine). */
export function bind(project: Project, fontName: string): { bound?: Bound; diagnostics: Diagnostic[] } {
  const font = project.index.get(`Font/${fontName}`);
  if (!font) return { diagnostics: [nowhere(`Font/${fontName}`, `no such Font. Expected one of: ${quote(fontsOf(project).map((d) => d.metadata.name))}`)] };
  const sink = new Sink();
  const reach = bindFont(project, font, sink);
  warnUnused(project, sink);
  const ids = new Set([font, ...reach.flavors, ...reach.glyphs, ...reach.parts, ...reach.filters].map(docId));
  for (const d of duplicates(project)) if (ids.has(d.doc)) sink.add(d);
  const diagnostics = tidy(sink.items);
  if (diagnostics.some((d) => d.severity === "error")) return { diagnostics };
  return { bound: makeBound(fontName, font.spec.upm, [font, ...reach.flavors, ...reach.glyphs, ...reach.parts, ...reach.filters]), diagnostics };
}

/**
 * Bind every Font, then check the documents no Font reaches for references and names.
 * A problem in one Font never blocks another.
 */
export function bindAll(project: Project): { results: { font: string; bound?: Bound }[]; diagnostics: Diagnostic[] } {
  const find = finder(project);
  const sink = new Sink();
  const results = fontsOf(project).map((f) => {
    const r = bind(project, f.metadata.name);
    r.diagnostics.forEach((d) => sink.add(d));
    return { font: f.metadata.name, bound: r.bound };
  });
  const reached = new Set<Doc>();
  for (const f of fontsOf(project)) { const r = reachOf(find, f); [f, ...r.flavors, ...r.glyphs, ...r.parts, ...r.filters].forEach((d) => reached.add(d)); }
  duplicates(project).forEach((d) => sink.add(d));
  checkLoose(find, project.docs.filter((d) => !reached.has(d)), project.docs.filter((d) => d.kind === "Flavor"), project.docs.filter((d) => d.kind === "Glyph"), sink);
  return { results, diagnostics: tidy(sink.items) };
}
