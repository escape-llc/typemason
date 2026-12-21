// Expression language for the font YAML. Parses to an AST; expr.ts evaluates it.
// Pure arithmetic only: no conditionals, loops or user-defined functions.
// Names cannot contain "-" (it always means minus): use x_height, not x-height.
{{
  const ARITY = { min: [2, Infinity], max: [2, Infinity], clamp: [3, 3], lerp: [3, 3], abs: [1, 1], sin: [1, 1], cos: [1, 1], atan2: [2, 2], hypot: [2, 2], sqrt: [1, 1] };
  const fold = (head, tail) =>
    tail.reduce((left, [op, right]) => ({ type: "bin", op, left, right }), head);
}}

Start = _ @Sum _

Sum     = head:Product tail:(_ @[+-] _ @Product)* { return fold(head, tail); }
Product = head:Unary   tail:(_ @[*/] _ @Unary)*   { return fold(head, tail); }

Unary
  = "-" _ arg:Unary { return { type: "neg", arg }; }
  / Primary

Primary
  = Number
  / Call
  / Ref
  / "(" _ @Sum _ ")"

Call
  = fn:Name _ "(" _ list:Args? _ ")" {
      const args = list ?? [];
      if (!Object.hasOwn(ARITY, fn))
        error(`Unknown function "${fn}". Available: ${Object.keys(ARITY).join(", ")}`);
      const [lo, hi] = ARITY[fn];
      if (args.length < lo || args.length > hi)
        error(`${fn}() takes ${lo === hi ? lo : `at least ${lo}`} argument(s), got ${args.length}`);
      return { type: "call", fn, args };
    }

Args = head:Sum tail:(_ "," _ @Sum)* { return [head, ...tail]; }

// Dotted path: stem, left.top_right.x, spine.mid.width
Ref "reference" = path:$(Name ("." Name)*) { return { type: "ref", path }; }

Name = $([A-Za-z_] [A-Za-z0-9_]*)

// The lookahead rejects "400w", a likely slip for "400*w".
Number "number"
  = text:$([0-9]+ ("." [0-9]+)? / "." [0-9]+) ![A-Za-z_] { return { type: "num", value: parseFloat(text) }; }

_ "whitespace" = [ \t\r\n]*
