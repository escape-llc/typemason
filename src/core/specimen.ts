// The specimen section of the per-font proof page (issue #59): the compiled variable font set in a text area, with a
// slider per axis and a size slider. Pure: the caller says which TTF file exists; nothing here touches disk.
// Plain HTML and a few lines of inline script; no network, no libraries; the font is loaded by a relative url.

export interface SpecimenAxis { tag: string; name: string; min: number; default: number; max: number }
export interface SpecimenInput {
  /** The Font's family name (shown in the heading). */
  family: string;
  /** The file name of the compiled font, in the same folder as the page. */
  file: string;
  axes: SpecimenAxis[];
  /** Code points of the Font's glyphs, in glyph order. Whatever the Font has, and nothing else, ends up in the default text. */
  codepoints: number[];
}

const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** The CSS family name the page gives the compiled font. */
export const SPECIMEN_FAMILY = "TypemasonSpecimen";
const WORDS = ["Hill", "Wave", "Exile", "Mix", "Tall", "Fill", "Wile", "Zeal", "Axe", "Yellow", "Line", "Kevin", "Elm", "Time", "Fix"];

/** The default specimen text: every character the Font has once, in glyph order, then a line of words built only from those characters. */
export function specimenText(codepoints: number[]): string {
  const have = new Set(codepoints);
  const seen = new Set<number>();
  const chars = codepoints.filter((c) => c > 0x20 && !(c >= 0x7f && c <= 0xa0) && !seen.has(c) && !!seen.add(c)).map((c) => String.fromCodePoint(c));
  const sep = have.has(0x20) ? " " : "";
  const words = WORDS.filter((w) => [...w].every((ch) => have.has(ch.codePointAt(0)!)));
  const line = words.length ? words.join(sep) : "";
  return [chars.join(""), line].filter((x) => x !== "").join("\n");
}

/** The section: heading, @font-face, text area, one slider per axis, a size slider and the script. */
export function renderSpecimen(input: SpecimenInput): string {
  const { axes } = input;
  const range = (tag: string) => axes.find((a) => a.tag === tag);
  const faceLines = [`font-family:${SPECIMEN_FAMILY}`, `src:url("${esc(encodeURI(input.file))}") format("truetype")`];
  const w = range("wght"), s = range("wdth");
  if (w) faceLines.push(`font-weight:${w.min} ${w.max}`);
  if (s) faceLines.push(`font-stretch:${s.min}% ${s.max}%`);
  const sliders = axes.map((a) =>
    `<label>${esc(a.name)} <small>${esc(a.tag)}</small> <input type="range" data-axis="${esc(a.tag)}" min="${a.min}" max="${a.max}" step="any" value="${a.default}"> <output>${a.default}</output></label>`);
  const text = esc(specimenText(input.codepoints));
  return `<section id="specimen">
<h2>Specimen <small>${esc(input.family)}, ${esc(input.file)}</small></h2>
<style>@font-face{${faceLines.join(";")}}#specimen textarea{font-family:${SPECIMEN_FAMILY};width:100%;box-sizing:border-box;min-height:4em;font-size:64px;line-height:1.2;border:1px solid #ccc}#specimen label{display:block;margin:.3em 0}#specimen input[type=range]{width:240px;vertical-align:middle}#specimen output{font-family:monospace}</style>
<textarea id="specimen-text" spellcheck="false">${text}</textarea>
${sliders.join("\n")}
<label>Size <small>px</small> <input type="range" id="specimen-size" min="12" max="200" step="1" value="64"> <output>64</output></label>
<script>
(function () {
  var t = document.getElementById("specimen-text"), z = document.getElementById("specimen-size");
  var axes = document.querySelectorAll("#specimen input[data-axis]");
  function update() {
    var v = [];
    for (var i = 0; i < axes.length; i++) { v.push('"' + axes[i].dataset.axis + '" ' + axes[i].value); axes[i].nextElementSibling.textContent = axes[i].value; }
    t.style.fontVariationSettings = v.join(", ");
    t.style.fontSize = z.value + "px"; z.nextElementSibling.textContent = z.value;
  }
  var all = document.querySelectorAll("#specimen input");
  for (var i = 0; i < all.length; i++) all[i].addEventListener("input", update);
  update();
})();
</script>
</section>`;
}
