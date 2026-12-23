// Public entry to the pure core: strings in, data out.
// The order of work is: load, bind, then merge and resolve. Only a Bound (the result of bind) can run.
import type { Diagnostic, Merged } from "./contracts.ts";
import { assertBound } from "./bound.ts";
import { merge } from "./merge.ts";
import { type Resolved, resolve } from "./resolve.ts";

export { load, format, type Project, type SourceFile, type Doc } from "./project.ts";
export type { Diagnostic, Span, Source } from "./contracts.ts";
export { bind, bindAll } from "./bind.ts";
export { NotBoundError, type Bound } from "./bound.ts";
import type { Bound } from "./bound.ts";
export { merge } from "./merge.ts";
export { resolve, type Resolved } from "./resolve.ts";
export { explain } from "./explain.ts";
export { expand } from "./expand.ts";
export { place } from "./place.ts";
export { inspectGlyph, inspectFont, listCodepoints, type FontInspected, type FontGlyphEntry, type FontMasterEntry, type FontSummary, type Inspected, type InspectedInstance, type CodepointEntry } from "./inspect.ts";
export { space } from "./space.ts";
export { buildFont } from "./build.ts";
export { exportFont, type OutFile } from "./export.ts";
export { renderSpecimen, specimenText, type SpecimenInput, type SpecimenAxis } from "./specimen.ts";
export { renderProof, type ProofInput, type ProofGlyph, type ProofGuides } from "./proof.ts";

/** Merge and evaluate one glyph in one master. */
export function resolveGlyph(bound: Bound, glyph: string, master: string):
  { merged?: Merged; values?: Resolved; diagnostics: Diagnostic[] } {
  const b = assertBound(bound);
  const m = merge(b, glyph, master);
  if (!m.merged) return { diagnostics: m.diagnostics };
  const r = resolve(b, m.merged);
  return { merged: m.merged, values: r.values, diagnostics: [...m.diagnostics, ...r.diagnostics] };
}
export { parseSettings, defaultSettings, stageNames, enabledStages, defaultStageCommands, type Settings, type SettingsResult, type StageName, type StageConfig, type Stages } from "./settings.ts";
export { createJobRunner, type JobRequest, type JobEvent, type JobResult, type JobHandler, type JobContext, type JobRunner } from "./jobs.ts";
export { encodeCommand, encodeItem, parseCommand, parseItem, type JobCommand } from "./jobwire.ts";
export * from "./knotedit.ts";
