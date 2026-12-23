"use client";
import { useEffect, useMemo, useState } from "react";
import { Alert, AppShell, Button, HStack, Sidebar, Text, ToolcribProvider } from "#toolcrib";
import { foundryFiles, loadFoundry } from "./foundry.ts";
import { diagnosticRows, totals } from "./views/diagnostics.ts";
import { OverviewView } from "./views/OverviewView.tsx";
import { DiagnosticsView } from "./views/DiagnosticsView.tsx";
import { UnicodeView } from "./views/UnicodeView.tsx";
import { JobsView } from "./views/JobsView.tsx";
import { GlyphView } from "./views/GlyphView.tsx";
import type { JobClient } from "./jobs/client.ts";
import type { LaunchResult } from "./workspace/launch.ts";

export interface Launcher { start(): Promise<LaunchResult>; openFolder(): Promise<LaunchResult | null> }

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function App({ launcher, jobs, readOutput }: { launcher?: Launcher; jobs?: JobClient; readOutput?: (path: string) => Promise<string> }) {
  const [view, setView] = useState<"overview" | "unicode" | "jobs" | "diagnostics">("overview");
  // Without a launcher the bundled foundry shows at once (browser and tests). With one, the workspace arrives asynchronously.
  const [ws, setWs] = useState<LaunchResult | null>(() => (launcher ? null : { path: "", files: foundryFiles() }));
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<{ font: string; glyph: string } | null>(null);

  useEffect(() => {
    if (!launcher) return;
    let live = true;
    launcher.start().then((r) => { if (live) setWs(r); }, (e) => { if (live) setError(message(e)); });
    return () => { live = false; };
  }, [launcher]);

  const onOpenFolder = async () => {
    if (!launcher) return;
    try {
      const r = await launcher.openFolder();
      if (r) { setWs({ path: r.path, files: r.files }); setError(null); setOpen(null); }
    } catch (e) { setError(message(e)); }
  };

  const loaded = useMemo(() => loadFoundry(ws?.files ?? []), [ws]);
  const rows = useMemo(() => diagnosticRows(loaded.diagnostics), [loaded]);
  const t = totals(rows);
  return (
    <ToolcribProvider>
      <AppShell layout="sidebar-left">
        <AppShell.Header>
          <HStack gap="md" align="center" justify="between">
            <Text as="span" weight="bold">Typemason</Text>
            {launcher && (
              <HStack gap="md" align="center">
                {ws && <Text as="span" size="sm" tone="secondary" mono data-testid="workspace-path">{ws.path}</Text>}
                <Button variant="outline" size="sm" onClick={onOpenFolder}>Open folder</Button>
              </HStack>
            )}
          </HStack>
        </AppShell.Header>
        <AppShell.Sidebar>
          <Sidebar
            aria-label="Views" activeId={view}
            onItemClick={(id) => { setOpen(null); setView(id === "diagnostics" || id === "unicode" || id === "jobs" ? id : "overview"); }}
            items={[{ id: "overview", label: "Overview" }, { id: "unicode", label: "Unicode" }, ...(jobs ? [{ id: "jobs", label: "Jobs" }] : []), { id: "diagnostics", label: `Diagnostics (${t.total})` }]}
          />
        </AppShell.Sidebar>
        <AppShell.Main>
          {error && <Alert subtheme="error"><Alert.Description>{error}</Alert.Description></Alert>}
          {ws?.notice && <Alert subtheme="warning"><Alert.Description>{ws.notice}</Alert.Description></Alert>}
          {!ws ? (error ? null : <div role="status"><Text as="p">Loading workspace…</Text></div>)
            : view === "overview" ? <OverviewView counts={loaded.counts} errors={t.errors} warnings={t.warnings} />
            : open ? (
              <>
                <div><Button variant="outline" size="sm" onClick={() => setOpen(null)}>Back</Button></div>
                <GlyphView key={`${open.font}/${open.glyph}`} font={open.font} glyph={open.glyph} masters={loaded.masters[open.font] ?? []} inspect={(m) => loaded.inspect(open.font, open.glyph, m)!} workspace={ws?.path ?? ""} />
              </>
            )
            : view === "unicode" ? <UnicodeView fonts={loaded.fonts} codepoints={loaded.codepoints} onOpenGlyph={(font, glyph) => setOpen({ font, glyph })} />
            : view === "jobs" && jobs ? <JobsView client={jobs} readOutput={readOutput} />
            : <DiagnosticsView rows={rows} />}
        </AppShell.Main>
      </AppShell>
    </ToolcribProvider>
  );
}