import { LayoutDashboard } from "lucide-react";
import { Block, CardSimple, Grid, HStack, Stat, Text, VStack } from "#toolcrib";
import type { Summary } from "../foundry.ts";

const KINDS = ["Part", "Filter", "Glyph", "Flavor", "Font"] as const;

export function OverviewView({ counts, errors, warnings }: { counts: Summary["counts"]; errors: number; warnings: number }) {
  return (
    <VStack gap="md">
      <HStack gap="sm" align="center"><LayoutDashboard aria-hidden size={22} /><Text as="p" size="xl" weight="bold">Overview</Text></HStack>
      <Text as="p" tone="secondary">Sample foundry loaded through the core.</Text>
      <CardSimple title="Documents" subtitle="loaded from the foundry">
        <Grid columns="auto-fit" minColWidth="10rem" gap="md" aria-label="document counts">
          {KINDS.map((k) => (
            <Block key={k} background="container" padding="md" radius="md" border data-testid={`count-${k}`}>
              <Text as="span" size="lg">{k}: <Text as="span" size="lg" weight="bold">{counts[k] ?? 0}</Text></Text>
            </Block>
          ))}
        </Grid>
      </CardSimple>
      <CardSimple title="Diagnostics" subtitle="errors and warnings across all documents">
        <Grid columns="auto-fit" minColWidth="10rem" gap="md">
          <Block background="container" padding="md" radius="md" border subtheme="error" data-testid="kpi-errors">
            <Stat label="Errors" value={errors} />
          </Block>
          <Block background="container" padding="md" radius="md" border subtheme="warning" data-testid="kpi-warnings">
            <Stat label="Warnings" value={warnings} />
          </Block>
        </Grid>
      </CardSimple>
    </VStack>
  );
}
