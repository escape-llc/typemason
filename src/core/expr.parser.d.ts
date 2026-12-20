import type { Node } from "./expr.ts";
export class SyntaxError extends Error {
  expected: unknown[]; found: string | null;
  location: { start: { offset: number; line: number; column: number }; end: { offset: number } };
}
export function parse(input: string): Node;
