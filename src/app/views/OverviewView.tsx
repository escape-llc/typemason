import { Block, Grid, Stat, Text, VStack } from "#toolcrib";
import type { Summary } from "../foundry.ts";

const KINDS = ["Part", "Filter", "Glyph", "Flavor", "Font"] as const;

export function OverviewView({ counts, errors, warnings }: { counts: Summary["counts"]; errors: number; warnings: number }) {
  return (
    <VStack gap="md">
      <Text as="p" size="xl" weight="bold">Overview</Text>
      <Text as="p" tone="secondary">Sample foundry loaded through the core.</Text>
      <Grid columns="auto-fit" minColWidth="10rem" gap="md" aria-label="document counts">
        {KINDS.map((k) => (
          <Block key={k} background="container" padding="md" radius="md" border data-testid={`count-${k}`}>
            <Text as="span" size="lg">{k}: <Text as="span" size="lg" weight="bold">{counts[k] ?? 0}</Text></Text>
          </Block>
        ))}
      </Grid>
      <Grid columns="auto-fit" minColWidth="10rem" gap="md">
        <Stat label="Errors" value={errors} />
        <Stat label="Warnings" value={warnings} />
      </Grid>
    </VStack>
  );
}
