"use client";
import { useMemo, useState } from "react";
import { Badge, DataTable, EmptyState, Input, Text, ToggleGroup, VStack, HStack, type Column } from "#toolcrib";
import { filterRows, totals, type DiagnosticRow } from "./diagnostics.ts";

type Sev = "all" | "error" | "warning";

const columns: Column<DiagnosticRow>[] = [
  {
    key: "severity", title: "Severity", sortable: true,
    render: ({ value }) => <Badge subtheme={value === "error" ? "error" : "warning"}>{String(value)}</Badge>,
  },
  { key: "location", title: "File", sortable: true, accessorFn: (r) => `${r.file}:${r.line}:${r.col}` },
  { key: "doc", title: "Document", sortable: true },
  { key: "valuePath", title: "Path / value", sortable: true, accessorFn: (r) => (r.text ? `${r.path} (${r.text})` : r.path) },
  { key: "message", title: "Message", sortable: true },
];

export function DiagnosticsView({ rows }: { rows: DiagnosticRow[] }) {
  const [query, setQuery] = useState("");
  const [severity, setSeverity] = useState<Sev>("all");
  const all = totals(rows);
  const shown = useMemo(() => filterRows(rows, { severity, query }), [rows, severity, query]);

  return (
    <VStack gap="md">
      <h2><Text as="span" size="xl" weight="bold">Diagnostics ({all.total}, {all.errors} error)</Text></h2>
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
        <DataTable<DiagnosticRow> id="diagnostics" data={shown} columns={columns} rowKey={(r) => r.id} pagination={false} />
      )}
    </VStack>
  );
}
