"use client";
import { useState } from "react";
import { Button, CardSimple, Content, Grid, ToggleGroup, VStack } from "#toolcrib";
import type { CodepointEntry } from "@core/index.ts";
import { codepointLabel, groupCodepoints } from "./unicode.ts";

const SUBTHEME = { built: undefined, error: "error", missing: "warning" } as const;

export function UnicodeView({ fonts, codepoints, onOpenGlyph }: { fonts: string[]; codepoints: Record<string, CodepointEntry[]>; onOpenGlyph?: (font: string, glyph: string) => void }) {
  const [font, setFont] = useState(fonts[0] ?? "");
  const [picked, setPicked] = useState<CodepointEntry | null>(null);
  const groups = groupCodepoints(codepoints[font] ?? []);
  return (
    <Content gap="md">
      <h2>Unicode ({font})</h2>
      {fonts.length > 1 && (
        <ToggleGroup
          aria-label="Font" type="single" value={font}
          onChange={(v) => { const n = Array.isArray(v) ? v[0] : v; if (n) { setFont(n); setPicked(null); } }}
          options={fonts.map((f) => ({ value: f, label: f }))}
        />
      )}
      <div data-testid="unicode-detail">
        {picked ? `${codepointLabel(picked.codepoint)} ${picked.char} · glyph ${picked.glyph || "none"} · ${picked.status}` : ""}
      </div>
      {picked && picked.glyph && onOpenGlyph && <div><Button variant="outline" size="sm" onClick={() => onOpenGlyph(font, picked.glyph)}>Open glyph</Button></div>}
      <VStack gap="md">
        {groups.map((g) => (
          <CardSimple key={g.class} title={g.label} subtitle={`${g.built} built, ${g.error} error, ${g.missing} missing`}>
            <Grid columns="auto-fill" minColWidth="4.5rem" gap="sm">
              {g.entries.map((e) => (
                <Button
                  key={e.codepoint} variant="outline" size="sm" subtheme={SUBTHEME[e.status]} onClick={() => setPicked(e)}
                  aria-label={`${e.char} ${codepointLabel(e.codepoint)} ${e.status}`}
                >
                  {e.char} {codepointLabel(e.codepoint)}
                </Button>
              ))}
            </Grid>
          </CardSimple>
        ))}
      </VStack>
    </Content>
  );
}
