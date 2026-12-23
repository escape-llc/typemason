"use client";
import { useEffect, useReducer } from "react";
import { Alert, Button, CardSimple, Content, HStack, Progress, Text, VStack } from "#toolcrib";
import type { JobClient, JobState, JobStatus } from "../jobs/client.ts";

const KINDS = ["check", "export", "compile"] as const;
const SUBTHEME: Record<JobStatus, "info" | "success" | "error" | "warning"> = { running: "info", succeeded: "success", failed: "error", cancelled: "warning" };

function JobCard({ job, client }: { job: JobState; client: JobClient }) {
  const errors = job.diagnostics.filter((d) => d.severity === "error").length;
  const warnings = job.diagnostics.filter((d) => d.severity === "warning").length;
  return (
    <CardSimple title={`${job.kind} \u00b7 ${job.status}`} subtitle={job.phase || undefined}>
      <VStack gap="sm">
        <Progress aria-label={`${job.kind} progress`} value={Math.round(job.progress * 100)} max={100} subtheme={SUBTHEME[job.status]} />
        <Text as="p" size="sm" tone="secondary">{errors} errors, {warnings} warnings</Text>
        {job.status === "running" && <HStack gap="sm"><Button variant="outline" size="sm" onClick={() => client.cancel(job.id)}>Cancel</Button></HStack>}
        <pre data-testid={`job-log-${job.id}`}>{job.log.join("\n")}</pre>
      </VStack>
    </CardSimple>
  );
}

export function JobsView({ client }: { client: JobClient }) {
  // Re-render on every client change. (Not useSyncExternalStore: a client may hand out a fresh array per call.)
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => { tick(); return client.subscribe(tick); }, [client]);
  const jobs = client.jobs(), notices = client.notices();
  return (
    <Content gap="md">
      <h2>Jobs</h2>
      <HStack gap="sm">
        {KINDS.map((k) => <Button key={k} variant="outline" onClick={() => { void client.run(k); }}>{`Run ${k}`}</Button>)}
      </HStack>
      {notices.map((n, i) => <Alert key={i} subtheme="warning"><Alert.Description>{n}</Alert.Description></Alert>)}
      {[...jobs].reverse().map((j) => <JobCard key={j.id} job={j} client={client} />)}
    </Content>
  );
}