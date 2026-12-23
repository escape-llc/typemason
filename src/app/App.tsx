"use client";
import { useMemo, useState } from "react";
import { AppShell, Sidebar, ToolcribProvider } from "#toolcrib";
import { foundryFiles, loadFoundry } from "./foundry.ts";
import { diagnosticRows, totals } from "./views/diagnostics.ts";
import { OverviewView } from "./views/OverviewView.tsx";
import { DiagnosticsView } from "./views/DiagnosticsView.tsx";
import { UnicodeView } from "./views/UnicodeView.tsx";

export function App() {
  const [view, setView] = useState<"overview" | "unicode" | "diagnostics">("overview");
  const loaded = useMemo(() => loadFoundry(foundryFiles()), []);
  const rows = useMemo(() => diagnosticRows(loaded.diagnostics), [loaded]);
  const t = totals(rows);
  return (
    <ToolcribProvider>
      <AppShell layout="sidebar-left">
        <AppShell.Header>Typemason</AppShell.Header>
        <AppShell.Sidebar>
          <Sidebar
            aria-label="Views" activeId={view}
            onItemClick={(id) => setView(id === "diagnostics" || id === "unicode" ? id : "overview")}
            items={[{ id: "overview", label: "Overview" }, { id: "unicode", label: "Unicode" }, { id: "diagnostics", label: `Diagnostics (${t.total})` }]}
          />
        </AppShell.Sidebar>
        <AppShell.Main>
          {view === "overview" ? <OverviewView counts={loaded.counts} errors={t.errors} warnings={t.warnings} />
            : view === "unicode" ? <UnicodeView fonts={loaded.fonts} codepoints={loaded.codepoints} />
            : <DiagnosticsView rows={rows} />}
        </AppShell.Main>
      </AppShell>
    </ToolcribProvider>
  );
}

