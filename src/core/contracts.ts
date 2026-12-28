// What passes between compiler stages. Types only; SPEC.md gives the rules.
// Every stage is a pure function, run once per glyph per master unless noted.
import type { Node } from "./expr.ts";

export type Point = readonly [x: number, y: number];
export type ParamType = "length" | "ratio" | "angle" | "knots" | "seed";

/** 1. merge: layers flattened into expressions, not yet evaluated. */
export interface Merged {
  glyph: string;            // output name
  structure: string;        // Glyph supplying `use`; differs after useGlyph
  master: string;
  tokens: Record<string, Expr>;
  params: Record<string, Expr>;
  sides: Record<string, Expr>;
  parts: Record<string, string>;
  filters: { name: string; use: string; with: Record<string, Expr> }[];
}
export interface Expr { node: Node; source: Source }
/** A place in a source file. Lines and columns start at 1, the end is exclusive, columns count UTF-16 units after any BOM. */
export interface Span { file: string; line: number; col: number; endLine: number; endCol: number }
/**
 * Where a value came from: the span of the value in its file, the document (`Kind/name`), the path inside it
 * (`spec.tokens.stem`) and the exact source text. `below` is the value this layer sat on (and replaced, unless
 * `usesPrev`). Powers `explain`.
 */
export interface Source { span: Span; doc: string; path: string; text: string; usesPrev?: boolean; below?: Source }

/** 2. place: numbers in font units, in glyph coordinates. */
export interface Skeleton {
  glyph: string;
  master: string;
  items: (Stroke | Shape)[];
  /** Ports of every placed instance, by instance id then port name, in glyph coordinates (`dir` in [0, 360)). */
  ports: Record<string, Record<string, { at: Point; dir?: number; width?: number }>>;
  /** Ids of instances that failed to place (their ports do not exist). */
  failed?: string[];
}
export interface Stroke {
  kind: "stroke";
  id: string;               // instance id, used in messages
  closed: boolean;          // true for a ring
  geometry: "line" | "curve"; // decided by the Part's kind (rings are "curve"); decides the segment type, never tension
  knots: Knot[];
  tension: number;
  cut: "square" | "flat";
  source?: Source;          // the `use[i]` entry that made it, for error messages
  trim?: Trim[];            // from the glyph's `trim` list, applied in expand (SPEC section 6)
}
/** Re-cut one end of a line stroke along a side rail of the line stroke `to`. */
export interface Trim {
  end: "start" | "end";
  to: string;                          // target instance id; "" for a flat target
  side: "left" | "right";
  sides?: "both" | "left" | "right";   // which side point of the end moves; undefined means both
  reach?: "segment" | "line";          // as written; undefined means the default (segment)
  flat?: { axis: "x" | "y"; at: number }; // a flat target: the line x = at or y = at, evaluated for this master
}
export interface Knot { name?: string; at: Point; dir: number; width: number; tension?: number; in?: CornerSide; out?: CornerSide }
/** One side of a corner knot (SPEC 5): a turn of the handle direction in degrees and a factor on its tension. */
export interface CornerSide { turn?: number; scale?: number }
export interface Shape { kind: "shape"; id: string; points: Point[]; source?: Source; trim?: Trim[] }

/** 3. expand: closed cubic contours. Outer runs counterclockwise, counters clockwise. */
export interface Outline { glyph: string; master: string; contours: Contour[] }
export interface Contour { id: string; start: Point; segments: Segment[] }
export type Segment =
  | { type: "line"; to: Point }
  | { type: "curve"; c1: Point; c2: Point; to: Point };

/** 4. space: outline moved to its left sidebearing and rounded to whole units. */
export interface Spaced extends Outline { advance: number; anchors: Record<string, Point> }

export type SkeletonFilter = (s: Skeleton, args: Record<string, number>) => Skeleton;
export type OutlineFilter = (o: Outline, args: Record<string, number>) => Outline;

/** 5. export: whole font, all masters. */
export interface Built {
  masters: { name: string; location: Record<string, number>; glyphs: Spaced[] }[];
}

/** One problem, located. `text` is the exact source slice of the value at `path` in `doc`. */
export interface Diagnostic {
  severity: "error" | "warning";
  span: Span;
  doc: string;
  path: string;
  text: string;
  message: string;
}
