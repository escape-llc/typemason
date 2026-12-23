"use client";
import { Stethoscope } from "lucide-react";
import { PageHeading } from "./PageHeading.tsx";
import { useMemo, useState } from "react";
import { Badge, Block, Content, EmptyState, HStack, Input, ScrollArea, Text, ToggleGroup, VStack } from "#toolcrib";
import { filterRows, totals, type DiagnosticRow } from "./diagnostics.ts";

type Sev = "all" | "error" | "warning";

// A diagnostic is a sentence, not a number, so it is a wrapping list item, not a table row: the message gets
// the full width and wraps, the details sit under it, and nothing can scroll sideways. Rows keep the ARIA
// `row`/`cell` roles inside a `table` so assistive tech still reads them as a list of records.
function DiagnosticItem({ row }: { row: DiagnosticRow }) {
  const detail = row.text ? `${row.path} (${row.text})` : row.path;
  return (
    <Block role="row" background="surface" border radius="md" padding="md" subtheme={row.severity === "error" ? "error" : undefined}>
      <HStack gap="md" align="start">
        <div role="cell"><Badge subtheme={row.severity}>{row.severity}</Badge></div>
        <VStack gap="xs">
          <div role="cell"><Text as="p" size="sm" weight="bold">{row.message}</Text></div>
          <div role="cell">
            <Text as="p" size="xs" tone="secondary">
              {row.doc}{row.doc && detail ? " · " : ""}{detail}
            </Text>
            <Text as="p" size="xs" tone="secondary" mono>{row.file}:{row.line}:{row.col}</Text>
          </div>
        </VStack>
      </HStack>
    </Block>
  );
}

export function DiagnosticsView({ rows }: { rows: DiagnosticRow[] }) {
  const [query, setQuery] = useState("");
  const [severity, setSeverity] = useState<Sev>("all");
  const all = totals(rows);
  const shown = useMemo(() => filterRows(rows, { severity, query }), [rows, severity, query]);

  return (
    <Content gap="md">
      <PageHeading icon={Stethoscope}>Diagnostics ({all.total}, {all.errors} error)</PageHeading>
      <HStack gap="md" align="center" wrap>
        <Input
          type="search" aria-label="Filter diagnostics" placeholder="Filter by file, document, path or message"
          value={query} onChange={(e) => setQuery(e.target.value)} clearable onClear={() => setQuery("")}
        />
        <ToggleGroup
          aria-label="Severity" type="single" value={severity}
          onChange={(v) => setSeverity((Array.isArray(v) ? v[0] : v) as Sev)}
          options={[{ value: "all", label: "All" }, { value: "error", label: "Errors" }, { value: "warning", label: "Warnings" }]}
        />
      </HStack>
      {shown.length === 0 ? (
        <div data-testid="diagnostics-empty">
          <EmptyState>
            <EmptyState.Title>No diagnostics match</EmptyState.Title>
            <EmptyState.Description>Clear the filter or choose another severity.</EmptyState.Description>
          </EmptyState>
        </div>
      ) : (
        <Content.Grow>
          <ScrollArea orientation="vertical" type="auto">
            <div role="table" aria-label="Diagnostics">
              <VStack gap="sm">
                {shown.map((r) => <DiagnosticItem key={r.id} row={r} />)}
              </VStack>
            </div>
          </ScrollArea>
        </Content.Grow>
      )}
    </Content>
  );
}
