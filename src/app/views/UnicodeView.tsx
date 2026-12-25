"use client";
import { useState } from "react";
import { CaseLower, CaseUpper, CircleAlert, Ellipsis, Hash, Languages, Pilcrow, Sigma, Type, type LucideIcon } from "lucide-react";
import { Accordion, Button, Content, Grid, HStack, Text, ToggleGroup, VStack } from "#toolcrib";
import type { CodepointEntry } from "@core/index.ts";
import { codepointLabel, groupCodepoints } from "./unicode.ts";
import { PageHeading } from "./PageHeading.tsx";

// Three looks that differ in fill and enabled state. Only an error carries an icon, so it never relies on colour alone.
const LOOK = {
  built: { variant: "primary", icon: undefined },
  error: { variant: "danger", icon: <CircleAlert aria-hidden size={14} /> },
  missing: { variant: "ghost", icon: undefined },
} as const;

const GROUP_ICON: Record<string, LucideIcon> = { "letter-upper": CaseUpper, "letter-lower": CaseLower, digit: Hash, punctuation: Pilcrow, symbol: Sigma, mark: Type, other: Ellipsis };

export function UnicodeView({ fonts, codepoints, onOpenGlyph, font: controlled, onFontChange }: {
  fonts: string[]; codepoints: Record<string, CodepointEntry[]>; onOpenGlyph?: (font: string, glyph: string) => void;
  /** Controlled Font (the breadcrumb returns here with a Font chosen). Omit to let the view keep it. */
  font?: string; onFontChange?: (font: string) => void;
}) {
  const [own, setOwn] = useState(fonts[0] ?? "");
  const font = controlled ?? own;
  const choose = (f: string) => { setOwn(f); onFontChange?.(f); };
  const groups = groupCodepoints(codepoints[font] ?? []);
  return (
    <Content gap="md">
      <PageHeading icon={Languages}>Unicode ({font})</PageHeading>
      {fonts.length > 1 && (
        <ToggleGroup
          aria-label="Font" type="single" value={font}
          onChange={(v) => { const n = Array.isArray(v) ? v[0] : v; if (n) choose(n); }}
          options={fonts.map((f) => ({ value: f, label: f }))}
        />
      )}
      <Accordion
        key={font} type="multiple" defaultValue={groups.map((g) => g.class)}
        items={groups.map((g) => ({
          value: g.class,
          title: <HStack gap="md" align="center">{(() => { const Icon = GROUP_ICON[g.class] ?? Ellipsis; return <Icon aria-hidden size={18} />; })()}<Text as="span" weight="bold">{g.label}</Text><Text as="span" size="sm" tone="secondary">{`${g.built} built, ${g.error} error, ${g.missing} missing`}</Text></HStack>,
          content: (
            <Grid columns="auto-fill" minColWidth="5.5rem" gap="sm">
              {g.entries.map((e) => (
                <Button
                  key={e.codepoint} size="sm" variant={LOOK[e.status].variant} leadingIcon={LOOK[e.status].icon}
                  disabled={e.status === "missing" || !e.glyph}
                  onClick={() => { if (e.glyph) onOpenGlyph?.(font, e.glyph); }}
                  aria-label={`${e.char} ${codepointLabel(e.codepoint)} ${e.status}`}
                >
                  <VStack gap="xs" align="center"><Text as="span">{e.char}</Text><Text as="span" size="sm">{codepointLabel(e.codepoint)}</Text></VStack>
                </Button>
              ))}
            </Grid>
          ),
        }))}
      />
    </Content>
  );
}
