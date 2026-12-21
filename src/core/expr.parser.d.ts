import type { Node } from "./expr.ts";
export class SyntaxError extends Error {
  /** null when the grammar raised the error itself (unknown function, wrong argument count). */
  expected: unknown[] | null; found: string | null;
  location: { start: { offset: number; line: number; column: number }; end: { offset: number } };
}
export function parse(input: string): Node;
