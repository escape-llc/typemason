// Validates every document against the schema, then checks what a schema can't:
// references between documents, ports, parameters and names used in expressions.
// Usage: tsx tools/check.ts [dir]
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { Ajv } from "ajv";
import { parse, parseAllDocuments } from "yaml";

type Doc = { file: string; kind: string; metadata: any; spec: any };
const root = resolve(process.argv[2] ?? ".");
const schema = parse(readFileSync(new URL("../schema/typemason.v1alpha1.schema.yaml", import.meta.url), "utf8"));
const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);

const errors: string[] = [];
const docs: Doc[] = [];
const REQUIRED_TOKENS = ["x_height", "cap_height", "ascender", "descender", "line_gap"];
const FUNCS = ["min", "max", "clamp", "lerp", "abs", "sin", "cos", "atan2", "hypot", "sqrt"];

const files = ["parts", "filters", "glyphs", "flavors", "fonts"].flatMap((d) => {
  try { return readdirSync(join(root, d)).filter((f) => /\.ya?ml$/.test(f)).map((f) => join(root, d, f)); }
  catch { return []; }
});
for (const path of files) {
  const file = relative(root, path);
  for (const y of parseAllDocuments(readFileSync(path, "utf8")) as any[]) {
    if (y.errors.length) { errors.push(...y.errors.map((e: Error) => `${file}: ${e.message}`)); continue; }
    const d = y.toJS();
    const id = `${file}: ${d?.kind ?? "?"}/${d?.metadata?.name ?? "?"}`;
    if (validate(d)) docs.push({ file, ...(d as object) } as Doc);
    else for (const e of validate.errors!) if (e.keyword === "not" && d?.kind === "Flavor")
      errors.push(`${id}${e.instancePath} a Tuning flavor can only change numbers, not swap parts or glyphs or add filters`);
    else if (e.keyword !== "if")
      errors.push(`${id}${e.instancePath} ${e.message}${e.params?.additionalProperty ? ` (${e.params.additionalProperty})` : ""}`);
  }
}

const index = new Map<string, Doc>();
const err = (d: Doc, msg: string) => errors.push(`${d.file}: ${d.kind}/${d.metadata.name} ${msg}`);
for (const d of docs) {
  const k = `${d.kind}/${d.metadata.name}`;
  if (index.has(k)) err(d, `is already defined in ${index.get(k)!.file}`);
  index.set(k, d);
}
const all = (kind: string) => docs.filter((d) => d.kind === kind);
const find = (d: Doc, kind: string, name: string) => {
  const hit = index.get(`${kind}/${name}`);
  if (!hit) err(d, `refers to missing ${kind}/${name}`);
  return hit;
};
const refs = (e: unknown) => (typeof e === "string" ? e.match(/[A-Za-z_][\w.]*/g) ?? [] : []);
/** Every name in every expression under `node` must be in scope. */
function scope(d: Doc, where: string, node: any, known: Set<string>) {
  if (Array.isArray(node)) node.forEach((n) => scope(d, where, n, known));
  else if (node && typeof node === "object")
    for (const [k, v] of Object.entries(node)) { if (k !== "name" && k !== "cut") scope(d, `${where}.${k}`, v, known); }
  else for (const r of refs(node)) if (!known.has(r) && !FUNCS.includes(r)) err(d, `${where}: unknown name "${r}"`);
}

const tokens = new Set(["upm", ...all("Flavor").flatMap((f) => Object.keys(f.spec.tokens ?? {}))]);
const sides = new Set(all("Flavor").flatMap((f) => Object.keys(f.spec.sides ?? {})));
const plus = (...more: Iterable<string>[]) => new Set([...tokens, ...more.flatMap((m) => [...m])]);

/** A part's ports: the declared ones plus named knots, start and end. */
function ports(part: Doc, args: any = {}): string[] {
  const s = part.spec, out = Object.keys(s.ports ?? {});
  if (s.line) out.push("start", "end");
  if (s.curve) {
    const knots = typeof s.curve.knots === "string" ? args[s.curve.knots] ?? [] : s.curve.knots;
    out.push("start", "end", ...knots.map((k: any) => k.name).filter(Boolean));
  }
  return out;
}

/** Same name, two meanings, depending on where you read it: not allowed. */
const shadow = (d: Doc, params: string[]) => {
  for (const k of params) if (tokens.has(k)) err(d, `param "${k}" hides the token of the same name`);
};

for (const f of all("Filter")) {
  shadow(f, Object.keys(f.spec.params));
  for (const [k, v] of Object.entries<any>(f.spec.params)) scope(f, `params.${k}`, v.default, tokens);
}

for (const p of all("Part")) {
  const params = Object.keys(p.spec.params);
  shadow(p, params);
  const known = plus(params);
  for (const [k, v] of Object.entries<any>(p.spec.params)) scope(p, `params.${k}`, v.default, known);
  for (const k of ["line", "curve", "ring", "shape", "ports"]) scope(p, k, p.spec[k], known);
  const kn = p.spec.curve?.knots;
  if (typeof kn === "string" && p.spec.params[kn]?.type !== "knots") err(p, `curve.knots: "${kn}" is not a knots param`);
}

for (const g of all("Glyph")) {
  const s = g.spec, seen = new Map<string, string[]>();
  const params = Object.keys(s.params ?? {});
  shadow(g, params);
  scope(g, "params", s.params, plus(params));
  const visible = () => plus(params, [...seen].flatMap(([id, ps]) => ps.flatMap((p) => ["x", "y", "dir", "width"].map((f) => `${id}.${p}.${f}`))));
  for (const u of s.use) {
    const part = find(g, "Part", u.part);
    if (seen.has(u.id)) err(g, `uses the id "${u.id}" twice`);
    if (!part) continue;
    const own = ports(part, u.with);
    for (const k of Object.keys(u.with ?? {})) if (!part.spec.params[k]) err(g, `${u.id}: ${u.part} has no param "${k}"`);
    for (const [k, p] of Object.entries<any>(part.spec.params)) {
      const given = u.with?.[k];
      if (given === undefined && p.default === undefined) err(g, `${u.id}: ${u.part} needs "${k}"`);
      if (given !== undefined && Array.isArray(given) !== (p.type === "knots")) err(g, `${u.id}.${k}: expected ${p.type}`);
    }
    for (const [mine, target] of Object.entries<string>(u.attach ?? {})) {
      const [id = "", port = ""] = target.split(".");
      if (!own.includes(mine)) err(g, `${u.id}: ${u.part} has no port "${mine}"`);
      if (!seen.has(id)) err(g, `${u.id}: "${id}" must be defined earlier`);
      else if (!seen.get(id)!.includes(port)) err(g, `${u.id}: "${id}" has no port "${port}"`);
    }
    if (Object.keys(u.attach ?? {}).length === 2 && !(part.spec.line || part.spec.curve)) err(g, `${u.id}: only lines and curves can attach at two ends`);
    scope(g, `${u.id}.with`, u.with, visible());
    scope(g, `${u.id}.at`, u.at, visible());
    seen.set(u.id, own);
  }
  scope(g, "anchors", s.anchors, visible());
  scope(g, "advance", s.advance, visible());
  for (const side of Object.values<string>(s.spacing ?? {})) if (!sides.has(side)) err(g, `no flavor defines the side "${side}"`);
}

const matches = (sel: any, g: Doc) => {
  const l = g.metadata.labels ?? {};
  return (!sel.matchNames || sel.matchNames.includes(g.metadata.name)) &&
    Object.entries(sel.matchLabels ?? {}).every(([k, v]) => l[k] === v) &&
    (sel.matchExpressions ?? []).every((e: any) =>
      e.operator === "In" ? e.values.includes(l[e.key]) : e.operator === "NotIn" ? !e.values.includes(l[e.key])
      : e.operator === "Exists" ? e.key in l : !(e.key in l));
};
for (const f of all("Flavor")) {
  scope(f, "tokens", f.spec.tokens, plus(["prev"]));
  scope(f, "sides", f.spec.sides, plus(["prev"]));
  for (const [from, to] of Object.entries<string>(f.spec.parts ?? {})) { find(f, "Part", from); find(f, "Part", to); }
  for (const x of f.spec.filters ?? []) {
    scope(f, `filters.${x.name}`, x.with, plus(["prev"]));
    const def = x.use && find(f, "Filter", x.use);
    if (!def) continue;
    for (const k of Object.keys(x.with ?? {})) if (!def.spec.params[k]) err(f, `filters.${x.name}: ${x.use} has no param "${k}"`);
    for (const [k, p] of Object.entries<any>(def.spec.params))
      if (p.default === undefined && x.with?.[k] === undefined) err(f, `filters.${x.name}: ${x.use} needs "${k}"`);
  }
  (f.spec.rules ?? []).forEach((r: any, i: number) => {
    const hit = all("Glyph").filter((g) => matches(r.selector, g));
    if (!hit.length) err(f, `rules[${i}] matches no glyphs`);
    if (r.useGlyph) find(f, "Glyph", r.useGlyph);
    for (const g of hit) for (const k of Object.keys(r.params ?? {}))
      if (!(k in (g.spec.params ?? {}))) err(f, `rules[${i}] sets "${k}", which Glyph/${g.metadata.name} does not expose`);
    scope(f, `rules[${i}].tokens`, r.tokens, plus(["prev"]));
    scope(f, `rules[${i}].params`, r.params, plus(["prev"], hit.flatMap((g) => Object.keys(g.spec.params ?? {}))));
  });
}

for (const f of all("Font")) {
  const s = f.spec, axes = new Map<string, any>((s.axes ?? []).map((a: any) => [a.tag, a]));
  const stack = s.layers.map((n: string) => find(f, "Flavor", n)).filter(Boolean) as Doc[];
  const has = new Set(stack.flatMap((l) => Object.keys(l.spec.tokens ?? {})));
  for (const t of REQUIRED_TOKENS) if (!has.has(t)) err(f, `layers never define the token "${t}"`);
  for (const m of s.masters) {
    const added = new Map<string, string>();
    for (const l of [...stack, ...m.layers.map((n: string) => index.get(`Flavor/${n}`)).filter(Boolean)] as Doc[])
      for (const x of l.spec.filters ?? []) {
        if (x.use && added.has(x.name)) err(f, `Flavor/${l.metadata.name} adds filter "${x.name}" a second time`);
        else if (x.use) added.set(x.name, x.use);
        else if (!added.has(x.name)) err(f, `Flavor/${l.metadata.name} adjusts filter "${x.name}", which no earlier layer adds`);
        else for (const k of Object.keys(x.with ?? {}))
          if (!index.get(`Filter/${added.get(x.name)}`)?.spec.params[k]) err(f, `Flavor/${l.metadata.name} sets "${k}" on filter "${x.name}", which has no such param`);
      }
  }
  if (s.glyphs[0] !== ".notdef") err(f, "glyphs must start with .notdef");
  const used = new Map<string, string>();
  for (const n of s.glyphs) for (const u of find(f, "Glyph", n)?.spec.unicodes ?? []) {
    if (used.has(u)) err(f, `${u} is claimed by both ${used.get(u)} and ${n}`);
    used.set(u, n);
  }
  const place = (what: string, loc: any = {}) => {
    for (const t of axes.keys()) if (!(t in loc)) err(f, `${what} has no ${t} location`);
    for (const [t, v] of Object.entries<any>(loc)) {
      const a = axes.get(t);
      if (!a) err(f, `${what} uses undeclared axis ${t}`);
      else if (v < a.min || v > a.max) err(f, `${what} is outside the ${t} range`);
    }
  };
  for (const a of axes.values()) if (!(a.min <= a.default && a.default <= a.max)) err(f, `axis ${a.tag} needs min <= default <= max`);
  for (const m of s.masters) {
    place(`master ${m.name}`, m.location);
    for (const n of m.layers) if (find(f, "Flavor", n)?.spec.type === "Style") err(f, `master ${m.name} uses Style flavor "${n}"; masters may only use Tuning flavors`);
  }
  for (const i of s.instances ?? []) place(`instance ${i.name}`, i.location);
  const dm = s.masters.find((m: any) => m.name === s.defaultMaster);
  if (!dm) err(f, `has no master named "${s.defaultMaster}"`);
  else for (const a of axes.values()) if (dm.location?.[a.tag] !== a.default) err(f, `defaultMaster must sit at the ${a.tag} default`);
}

if (errors.length) { console.error(errors.join("\n")); console.error(`\n${errors.length} problem(s)`); process.exit(1); }
console.log(`OK: ${["Part", "Filter", "Glyph", "Flavor", "Font"].map((k) => `${all(k).length} ${k}`).join(", ")}`);
