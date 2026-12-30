"use client";
import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, FolderOpen, LayoutDashboard, Languages, ListChecks, Stethoscope } from "lucide-react";
import { Alert, AppShell, Breadcrumb, Button, HStack, Sidebar, Text, ToolcribProvider } from "#toolcrib";
import { format, knotLocks, planKnotEdit } from "@core/index.ts";
import { foundryFiles, glyphSource, inspectEdited, loadFoundry } from "./foundry.ts";
import { diagnosticRows, totals } from "./views/diagnostics.ts";
import { OverviewView } from "./views/OverviewView.tsx";
import { DiagnosticsView } from "./views/DiagnosticsView.tsx";
import { UnicodeView } from "./views/UnicodeView.tsx";
import { JobsView } from "./views/JobsView.tsx";
import { GlyphView } from "./views/GlyphView.tsx";
import { GlyphEditor } from "./views/GlyphEditor.tsx";
import { canGoBack, canGoForward, createHistory, current, goBack, goForward, navigate, type Location, type NavHistory } from "./navHistory.ts";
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
  // One history drives the page: the current location says which page, glyph and editor show.
  const [hist, setHist] = useState<NavHistory>(() => createHistory({ page: "overview" }));
  const loc = current(hist);
  const view = loc.page === "glyph" || loc.page === "edit" ? "unicode" : loc.page;
  const open = loc.page === "glyph" || loc.page === "edit" ? { font: loc.font, glyph: loc.glyph } : null;
  const editing = loc.page === "edit";
  const go = (to: Location) => setHist((h) => navigate(h, to));
  // Without a launcher the bundled foundry shows at once (browser and tests). With one, the workspace arrives asynchronously.
  const [ws, setWs] = useState<LaunchResult | null>(() => (launcher ? null : { path: "", files: foundryFiles() }));
  const [error, setError] = useState<string | null>(null);
  const [editorDirty, setEditorDirty] = useState(false);
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);
  // Every way out of the editor (sidebar, breadcrumb) goes through here: with unsaved edits it asks first.
  const guard = (leave: () => void) => { if (editing && editorDirty) setPendingLeave(() => leave); else leave(); };
  const [uniFont, setUniFont] = useState<string | undefined>(undefined);
  const stepBack = () => guard(() => setHist(goBack));
  const stepForward = () => guard(() => setHist(goForward));

  // Alt+Left/Right and the mouse's back/forward buttons, on the whole document.
  useEffect(() => {
    const editable = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight") || editable(e.target)) return;
      const back = e.key === "ArrowLeft";
      if (!(back ? canGoBack(hist) : canGoForward(hist))) return;
      e.preventDefault();
      if (back) stepBack(); else stepForward();
    };
    const onMouse = (e: MouseEvent) => {
      if (e.button !== 3 && e.button !== 4) return;
      e.preventDefault();
      if (e.button === 3 ? canGoBack(hist) : canGoForward(hist)) { if (e.button === 3) stepBack(); else stepForward(); }
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mouseup", onMouse);
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("mouseup", onMouse); };
  });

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
      if (r) { setWs({ path: r.path, files: r.files }); setError(null); setHist(createHistory({ page: view })); }
    } catch (e) { setError(message(e)); }
  };

  const loaded = useMemo(() => loadFoundry(ws?.files ?? []), [ws]);
  const rows = useMemo(() => diagnosticRows(loaded.diagnostics), [loaded]);
  const t = totals(rows);
  const glyphFile = open && ws ? glyphSource(ws.files, open.glyph) : undefined;
  const locks = useMemo(() => (glyphFile && open ? knotLocks(glyphFile.text, open.glyph) : {}), [glyphFile, open]);
  // The edit screen inspects the glyph as if its text were the file, without touching the workspace.
  // An edit the Font cannot be bound with comes back as an inspection with no instances and the errors; null only without a glyph file.
  const inspectSource = (text: string, master: string) => (open && glyphFile ? inspectEdited(loadFoundry(ws!.files.map((f) => (f === glyphFile ? { ...f, text } : f))), open.font, open.glyph, master) : null);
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
            <HStack gap="sm" align="center">
              <Button variant="ghost" size="sm" icon={<ArrowLeft aria-hidden size={16} />} aria-label="Go back" disabled={!canGoBack(hist)} onClick={stepBack} />
              <Button variant="ghost" size="sm" icon={<ArrowRight aria-hidden size={16} />} aria-label="Go forward" disabled={!canGoForward(hist)} onClick={stepForward} />
              <Text as="span" weight="bold">Typemason</Text>
            </HStack>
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
            onItemClick={(id) => guard(() => go({ page: id === "diagnostics" || id === "unicode" || id === "jobs" ? id : "overview" }))}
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
          <div key={open ? `glyph/${open.font}/${open.glyph}` : view} data-testid="page-scroll" style={{ height: "100%", overflowY: "auto", overflowX: "hidden", ...(open ? { display: "flex", flexDirection: "column" } : {}) /* a glyph screen fills the page height */ }}>
          <Breadcrumb>
            {open ? <Breadcrumb.Item onClick={() => guard(() => go({ page: "unicode" }))}>Unicode</Breadcrumb.Item> : <Breadcrumb.Item>{PAGE[view]}</Breadcrumb.Item>}
            {open && <Breadcrumb.Item onClick={() => guard(() => go({ page: "unicode" }))}>{open.font}</Breadcrumb.Item>}
            {open && (editing ? <Breadcrumb.Item onClick={() => guard(() => go({ page: "glyph", font: open.font, glyph: open.glyph }))}>Glyph {open.glyph}</Breadcrumb.Item> : <Breadcrumb.Item>Glyph {open.glyph}</Breadcrumb.Item>)}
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
            : open && editing && glyphFile ? <GlyphEditor key={`${open.font}/${open.glyph}`} font={open.font} glyph={open.glyph} masters={loaded.masters[open.font] ?? []} source={glyphFile.text} inspectSource={inspectSource} save={saveSource} onClose={() => go({ page: "glyph", font: open.font, glyph: open.glyph })} onDirtyChange={setEditorDirty} workspace={ws?.path ?? ""} />
            : open ? <GlyphView key={`${open.font}/${open.glyph}`} font={open.font} glyph={open.glyph} masters={loaded.masters[open.font] ?? []} inspect={(m) => loaded.inspect(open.font, open.glyph, m)!} workspace={ws?.path ?? ""} editKnot={editKnot} lockedKnots={locks} onEdit={glyphFile ? () => go({ page: "edit", font: open.font, glyph: open.glyph }) : undefined} />
            : view === "unicode" ? <UnicodeView fonts={loaded.fonts} codepoints={loaded.codepoints} font={uniFont} onFontChange={setUniFont} onOpenGlyph={(font, glyph) => go({ page: "glyph", font, glyph })} />
            : view === "jobs" && jobs ? <JobsView client={jobs} readOutput={readOutput} />
            : <DiagnosticsView rows={rows} />}
          </div>
        </AppShell.Main>
      </AppShell>
    </ToolcribProvider>
  );
}