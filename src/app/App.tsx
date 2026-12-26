"use client";
import { useEffect, useMemo, useState } from "react";
import { FolderOpen, LayoutDashboard, Languages, ListChecks, Stethoscope } from "lucide-react";
import { Alert, AppShell, Breadcrumb, Button, HStack, Sidebar, Text, ToolcribProvider } from "#toolcrib";
import { format, knotLocks, planKnotEdit } from "@core/index.ts";
import { foundryFiles, glyphSource, loadFoundry } from "./foundry.ts";
import { diagnosticRows, totals } from "./views/diagnostics.ts";
import { OverviewView } from "./views/OverviewView.tsx";
import { DiagnosticsView } from "./views/DiagnosticsView.tsx";
import { UnicodeView } from "./views/UnicodeView.tsx";
import { JobsView } from "./views/JobsView.tsx";
import { GlyphView } from "./views/GlyphView.tsx";
import { GlyphEditor } from "./views/GlyphEditor.tsx";
import type { JobClient } from "./jobs/client.ts";
import type { LaunchResult } from "./workspace/launch.ts";

export interface Launcher {
  start(): Promise<LaunchResult>; openFolder(): Promise<LaunchResult | null>;
  /** Save one foundry source file (path relative to the foundry folder). Without it edits stay in memory. */
  writeSource?(path: string, text: string): Promise<void>;
}

const PAGE = { overview: "Overview", unicode: "Unicode", jobs: "Jobs", diagnostics: "Diagnostics" } as const;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function App({ launcher, jobs, readOutput }: { launcher?: Launcher; jobs?: JobClient; readOutput?: (path: string) => Promise<string> }) {
  const [view, setView] = useState<"overview" | "unicode" | "jobs" | "diagnostics">("overview");
  // Without a launcher the bundled foundry shows at once (browser and tests). With one, the workspace arrives asynchronously.
  const [ws, setWs] = useState<LaunchResult | null>(() => (launcher ? null : { path: "", files: foundryFiles() }));
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<{ font: string; glyph: string } | null>(null);
  const [editing, setEditing] = useState(false);
  const [editorDirty, setEditorDirty] = useState(false);
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);
  // Every way out of the editor (sidebar, breadcrumb) goes through here: with unsaved edits it asks first.
  const guard = (leave: () => void) => { if (editing && editorDirty) setPendingLeave(() => leave); else leave(); };
  const [uniFont, setUniFont] = useState<string | undefined>(undefined);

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
  const glyphFile = open && ws ? glyphSource(ws.files, open.glyph) : undefined;
  const locks = useMemo(() => (glyphFile && open ? knotLocks(glyphFile.text, open.glyph) : {}), [glyphFile, open]);
  // Leaving the glyph (another glyph, view or folder) leaves the editor too.
  useEffect(() => { setEditing(false); }, [open, view]);
  // The edit screen inspects the glyph as if its text were the file, without touching the workspace.
  const inspectSource = (text: string, master: string) => (open && glyphFile ? loadFoundry(ws!.files.map((f) => (f === glyphFile ? { ...f, text } : f))).inspect(open.font, open.glyph, master) : null);
  const saveSource = async (text: string) => {
    if (!ws || !glyphFile) return { ok: false as const, errors: ["No source file found for this glyph."] };
    try { await launcher?.writeSource?.(glyphFile.path, text); } catch (e) { return { ok: false as const, errors: [`Could not save ${glyphFile.path}: ${message(e)}`] }; }
    setWs({ ...ws, files: ws.files.map((f) => (f === glyphFile ? { ...f, text } : f)) });
    return { ok: true as const };
  };
  // Drag a knot: plan the YAML edit, refuse it if it adds an error, save it, then re-inspect through the new files.
  const editKnot = async (instance: string, index: number, drop: { x: number; y: number }, master?: string) => {
    if (!open || !ws || !glyphFile) return { ok: false as const, errors: ["No source file found for this glyph."] };
    const ins = loaded.inspect(open.font, open.glyph, master ?? loaded.masters[open.font]?.[0] ?? "");
    const plan = planKnotEdit(glyphFile.text, open.glyph, instance, index, drop, { values: ins?.scope ?? {} });
    if (!plan.ok) return plan;
    const files = ws.files.map((f) => (f === glyphFile ? { ...f, text: plan.source } : f));
    const before = new Set(loaded.diagnostics.filter((d) => d.severity === "error").map(format));
    const added = loadFoundry(files).diagnostics.filter((d) => d.severity === "error").map(format).filter((m) => !before.has(m));
    if (added.length > 0) return { ok: false as const, errors: added };
    try { await launcher?.writeSource?.(glyphFile.path, plan.source); } catch (e) { return { ok: false as const, errors: [`Could not save ${glyphFile.path}: ${message(e)}`] }; }
    setWs({ ...ws, files });
    return { ok: true as const };
  };
  return (
    <ToolcribProvider>
      <AppShell layout="sidebar-left">
        <AppShell.Header>
          <HStack gap="md" align="center" justify="between">
            <Text as="span" weight="bold">Typemason</Text>
            {launcher && (
              <HStack gap="md" align="center">
                {ws && <Text as="span" size="sm" tone="secondary" mono data-testid="workspace-path">{ws.path}</Text>}
                <Button variant="outline" size="sm" leadingIcon={<FolderOpen aria-hidden size={14} />} onClick={onOpenFolder}>Open folder</Button>
              </HStack>
            )}
          </HStack>
        </AppShell.Header>
        <AppShell.Sidebar>
          <Sidebar
            aria-label="Views" activeId={view}
            onItemClick={(id) => guard(() => { setOpen(null); setView(id === "diagnostics" || id === "unicode" || id === "jobs" ? id : "overview"); })}
            items={[
              { id: "overview", label: "Overview", icon: <LayoutDashboard aria-hidden size={16} /> },
              { id: "unicode", label: "Unicode", icon: <Languages aria-hidden size={16} /> },
              ...(jobs ? [{ id: "jobs", label: "Jobs", icon: <ListChecks aria-hidden size={16} /> }] : []),
              { id: "diagnostics", label: `Diagnostics (${t.total})`, icon: <Stethoscope aria-hidden size={16} /> },
            ]}
          />
        </AppShell.Sidebar>
        <AppShell.Main>
          {/* AppShell.Main clips its content, so every page scrolls inside this box. Raw element: toolcrib's ScrollArea
              puts the overflow on an inner viewport, and the page needs one plain scroll container to reset on navigation. */}
          <div key={open ? `glyph/${open.font}/${open.glyph}` : view} data-testid="page-scroll" style={{ height: "100%", overflowY: "auto", overflowX: "hidden" }}>
          <Breadcrumb>
            {open ? <Breadcrumb.Item onClick={() => guard(() => setOpen(null))}>Unicode</Breadcrumb.Item> : <Breadcrumb.Item>{PAGE[view]}</Breadcrumb.Item>}
            {open && <Breadcrumb.Item onClick={() => guard(() => setOpen(null))}>{open.font}</Breadcrumb.Item>}
            {open && (editing ? <Breadcrumb.Item onClick={() => guard(() => setEditing(false))}>Glyph {open.glyph}</Breadcrumb.Item> : <Breadcrumb.Item>Glyph {open.glyph}</Breadcrumb.Item>)}
            {open && editing && <Breadcrumb.Item>Edit</Breadcrumb.Item>}
          </Breadcrumb>
          {pendingLeave && (
            <Alert subtheme="warning" action={<HStack gap="sm">
              <Button size="sm" variant="outline" onClick={() => { const go = pendingLeave; setPendingLeave(null); go(); }}>Discard changes</Button>
              <Button size="sm" variant="outline" onClick={() => setPendingLeave(null)}>Keep editing</Button>
            </HStack>}><Alert.Description>You have unsaved changes.</Alert.Description></Alert>
          )}
          {error && <Alert subtheme="error"><Alert.Description>{error}</Alert.Description></Alert>}
          {ws?.notice && <Alert subtheme="warning"><Alert.Description>{ws.notice}</Alert.Description></Alert>}
          {!ws ? (error ? null : <div role="status"><Text as="p">Loading workspace…</Text></div>)
            : view === "overview" ? <OverviewView counts={loaded.counts} errors={t.errors} warnings={t.warnings} />
            : open && editing && glyphFile ? <GlyphEditor key={`${open.font}/${open.glyph}`} font={open.font} glyph={open.glyph} masters={loaded.masters[open.font] ?? []} source={glyphFile.text} inspectSource={inspectSource} save={saveSource} onClose={() => setEditing(false)} onDirtyChange={setEditorDirty} workspace={ws?.path ?? ""} />
            : open ? <GlyphView key={`${open.font}/${open.glyph}`} font={open.font} glyph={open.glyph} masters={loaded.masters[open.font] ?? []} inspect={(m) => loaded.inspect(open.font, open.glyph, m)!} workspace={ws?.path ?? ""} editKnot={editKnot} lockedKnots={locks} onEdit={glyphFile ? () => setEditing(true) : undefined} />
            : view === "unicode" ? <UnicodeView fonts={loaded.fonts} codepoints={loaded.codepoints} font={uniFont} onFontChange={setUniFont} onOpenGlyph={(font, glyph) => setOpen({ font, glyph })} />
            : view === "jobs" && jobs ? <JobsView client={jobs} readOutput={readOutput} />
            : <DiagnosticsView rows={rows} />}
          </div>
        </AppShell.Main>
      </AppShell>
    </ToolcribProvider>
  );
}