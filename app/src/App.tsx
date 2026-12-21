import { foundryFiles, summarize } from "./foundry.ts";

const KINDS = ["Part", "Filter", "Glyph", "Flavor", "Font"] as const;

export function App() {
  const s = summarize(foundryFiles());
  return (
    <main style={{ fontFamily: "system-ui, sans-serif", padding: "1rem 2rem" }}>
      <h1>Typemason</h1>
      <p>Sample foundry loaded through the core.</p>
      <ul aria-label="document counts">
        {KINDS.map((k) => <li key={k} data-testid={`count-${k}`}>{k}: {s.counts[k]}</li>)}
      </ul>
      <h2>Diagnostics ({s.diagnostics.length}, {s.errors} error)</h2>
      <ul aria-label="diagnostics">
        {s.diagnostics.map((d) => <li key={d}><code>{d}</code></li>)}
      </ul>
    </main>
  );
}
