import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { App } from "./App.tsx";

// Expected numbers come from `npm run check` at the repo root ("OK: 24 Part, 5 Filter, 76 Glyph, 6 Flavor, 4 Font"), not from the app.
describe("smoke page", () => {
  it("shows the same document counts as npm run check, with no errors", () => {
    render(<App />);
    const want = { Part: 24, Filter: 5, Glyph: 76, Flavor: 6, Font: 4 };
    for (const [kind, n] of Object.entries(want)) expect(screen.getByTestId(`count-${kind}`).textContent).toBe(`${kind}: ${n}`);
    expect(screen.getByRole("heading", { name: /Diagnostics \(\d+, 0 error\)/ })).toBeTruthy();
  });
});
