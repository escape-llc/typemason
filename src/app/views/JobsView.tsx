"use client";
import { useEffect, useReducer, useRef, useState } from "react";
import { Alert, Button, CardSimple, Content, HStack, Progress, Text, VStack } from "#toolcrib";
import { ListChecks, Play, Square } from "lucide-react";
import { PageHeading } from "./PageHeading.tsx";
import type { JobClient, JobState, JobStatus } from "../jobs/client.ts";

const KINDS = ["check", "export", "compile"] as const;
const SUBTHEME: Record<JobStatus, "info" | "success" | "error" | "warning"> = { running: "info", succeeded: "success", failed: "error", cancelled: "warning" };

function JobCard({ job, client, onOutput }: { job: JobState; client: JobClient; onOutput: (path: string) => void }) {
  const errors = job.diagnostics.filter((d) => d.severity === "error").length;
  const warnings = job.diagnostics.filter((d) => d.severity === "warning").length;
  return (
    <CardSimple title={`${job.kind} \u00b7 ${job.status}`} subtitle={job.phase || undefined}>
      <VStack gap="sm">
        <Progress aria-label={`${job.kind} progress`} value={Math.round(job.progress * 100)} max={100} subtheme={SUBTHEME[job.status]} />
        <Text as="p" size="sm" tone="secondary">{errors} errors, {warnings} warnings</Text>
        {job.status === "running" && <HStack gap="sm"><Button variant="outline" size="sm" leadingIcon={<Square aria-hidden size={14} />} onClick={() => client.cancel(job.id)}>Cancel</Button></HStack>}
        {job.outputs.length > 0 && (
          <VStack gap="sm">
            <Text as="span" size="sm" weight="bold">Outputs</Text>
            <HStack gap="sm" wrap>{job.outputs.map((p) => <Button key={p} variant="ghost" size="sm" onClick={() => onOutput(p)}>{p}</Button>)}</HStack>
          </VStack>
        )}
        <pre data-testid={`job-log-${job.id}`}>{job.log.join("\n")}</pre>
      </VStack>
    </CardSimple>
  );
}

export function JobsView({ client, readOutput }: { client: JobClient; readOutput?: (path: string) => Promise<string> }) {
  // Re-render on every client change. (Not useSyncExternalStore: a client may hand out a fresh array per call.)
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => { tick(); return client.subscribe(tick); }, [client]);
  const jobs = client.jobs(), notices = client.notices();
  const [preview, setPreview] = useState<{ path: string; src: string } | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const latest = useRef(0);
  const onOutput = (path: string) => {
    if (!readOutput || !/\.svg$/i.test(path)) return;
    const mine = ++latest.current;
    setReadError(null);
    // An <img> with a data URL, never injected markup: scripts inside a file cannot run.
    readOutput(path).then(
      (text) => { if (mine === latest.current) setPreview({ path, src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}` }); },
      (e) => { if (mine === latest.current) { setPreview(null); setReadError(`${path}: ${e instanceof Error ? e.message : String(e)}`); } },
    );
  };
  return (
    <Content gap="md">
      <PageHeading icon={ListChecks}>Jobs</PageHeading>
      <HStack gap="sm">
        {KINDS.map((k) => <Button key={k} variant="outline" leadingIcon={<Play aria-hidden size={14} />} onClick={() => { void client.run(k); }}>{`Run ${k}`}</Button>)}
      </HStack>
      {notices.map((n, i) => <Alert key={i} subtheme="warning"><Alert.Description>{n}</Alert.Description></Alert>)}
      {readError && <Alert subtheme="error"><Alert.Description>{readError}</Alert.Description></Alert>}
      {preview && (
        <div data-testid="output-preview">
          <h3>{preview.path}</h3>
          {/* No toolcrib image component exists; fit the proof to the panel width (proofs are very wide strips). */}
          <img alt={preview.path} src={preview.src} style={{ maxWidth: "100%", height: "auto" }} />
        </div>
      )}
      {[...jobs].reverse().map((j) => <JobCard key={j.id} job={j} client={client} onOutput={onOutput} />)}
    </Content>
  );
}