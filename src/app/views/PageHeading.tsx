"use client";
import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

/** A page title with a decorative lucide icon in front. The icon is hidden from screen readers. */
export function PageHeading({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  // Raw svg style: a small inline alignment nudge; toolcrib has no icon component.
  return <h2><Icon aria-hidden size={22} style={{ verticalAlign: "-0.2em", marginRight: "var(--ai-padding-sm, 0.5rem)" }} />{children}</h2>;
}
