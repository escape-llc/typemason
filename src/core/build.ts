// buildFont: for every glyph the Font lists and every master, run place, expand and space (SPEC section 8).
// The one loop both renderers (the proof and the UFO export) fold over. Every problem is reported; `built` exists only when there are none.
import type { Built, Diagnostic, Spaced } from "./contracts.ts";
import { assertBound, type Bound } from "./bound.ts";
import { expand } from "./expand.ts";
import { placeDetailed } from "./place.ts";
import { anchorDiagnostics, space } from "./space.ts";

export function buildFont(bound: Bound): { built?: Built; diagnostics: Diagnostic[] } {
  const b = assertBound(bound);
  const font = b.docs[`Font/${b.font}`]!;
  const diagnostics: Diagnostic[] = [];
  const masters: Built["masters"] = [];
  for (const m of font.spec.masters as { name: string; location: Record<string, number> }[]) {
    const glyphs: Spaced[] = [];
    for (const g of font.spec.glyphs as string[]) {
      const p = placeDetailed(b, g, m.name);
      diagnostics.push(...p.diagnostics);
      if (p.diagnostics.some((d) => d.severity === "error")) {
        // No outline, but a bad anchor is still its own problem (it names the anchor).
        if (p.skeleton) diagnostics.push(...anchorDiagnostics(b, g, m.name, p.skeleton));
        continue;
      }
      const e = expand(p.skeleton!);
      diagnostics.push(...e.diagnostics);
      if (!e.outline) continue;
      const s = space(b, e.outline, p.skeleton);
      diagnostics.push(...s.diagnostics);
      if (s.spaced) glyphs.push(s.spaced);
    }
    masters.push({ name: m.name, location: { ...m.location }, glyphs });
  }
  if (diagnostics.some((d) => d.severity === "error")) return { diagnostics };
  return { built: { masters }, diagnostics };
}
