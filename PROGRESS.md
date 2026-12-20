# Progress

## Status: design complete, no compiler code yet

Done:
- Schema for Part, Filter, Glyph, Flavor and Font (`schema/`)
- Sample sources for `.notdef space H O a e n o s v`, four masters
- Expression grammar and evaluator; evaluator tested, **grammar never run** (Peggy was not installed)
- Validator with 12 passing tests, including 11 must-fail cases
- Throwaway Python prototype proved the four masters draw and blend with matching points (`docs/`)

Not done:
- Unit types (length / ratio / angle) are specified but not checked
- `terminal`, part swapping, `useGlyph` and two-ended `attach` are defined but unused
- Drawing quality is rough: regular runs wide, `a` joins need work

Next: M0.
