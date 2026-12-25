import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";

const WIDTH = 1200;
const HEIGHT = 630;
const MARGIN = 80;
const ART = { width: 544, height: 340 };
const COLORS = { bg: "#f3efe7", strong: "#151310", "accent-warm": "#fe8019" };
const font = {
  loadSystemFonts: false,
  defaultFontFamily: "Manrope",
  fontFiles: ["Bold", "Regular"].map((style) => fileURLToPath(new URL(`../src/fonts/Manrope-${style}.ttf`, import.meta.url))),
};

const escapeXml = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const svg = (body) => new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" font-family="Manrope">${body}</svg>`, { font });
const textLine = (text, { size, weight, color }, y) => `<text x="${MARGIN}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${color}">${escapeXml(text)}</text>`;

// resvg has no CSS variables, so the drawing's theme colors are filled in here.
const placeArt = (art) => art
  .replace(/var\(--([\w-]+)\)/g, (_, name) => COLORS[name])
  .replace("<svg ", `<svg x="${WIDTH - ART.width - 40}" y="${HEIGHT - ART.height - 30}" width="${ART.width}" height="${ART.height}" `);

function wrap(text, style, width = WIDTH - 2 * MARGIN) {
  const fits = (line) => (svg(textLine(line, style, HEIGHT / 2)).getBBox()?.width ?? 0) <= width;
  return text.split(/\s+/).filter(Boolean).reduce((lines, word) => {
    const extended = lines.length ? `${lines.at(-1)} ${word}` : word;
    return lines.length && fits(extended) ? [...lines.slice(0, -1), extended] : [...lines, word];
  }, []);
}

// Link previews on X show little besides the image, so the title and description are drawn into it,
// along with the post's drawing when it has one.
export function renderPreviewCard({ title, description, art, site }) {
  const heading = { weight: 700, color: COLORS.strong };
  let titleLines;
  for (heading.size of [76, 66, 56, 46]) {
    titleLines = wrap(title, heading);
    if (titleLines.length <= (art ? 2 : 3)) break;
  }
  const summary = { size: 34, weight: 400, color: "#5f574e" };
  const titleTop = MARGIN + heading.size * 0.8;
  const titleStep = heading.size * 1.18;
  const summaryTop = titleTop + (titleLines.length - 1) * titleStep + 72;

  return svg([
    `<rect width="${WIDTH}" height="${HEIGHT}" fill="${COLORS.bg}"/>`,
    art ? placeArt(art) : "",
    ...titleLines.map((line, index) => textLine(line, heading, titleTop + index * titleStep)),
    ...wrap(description, summary, art ? WIDTH - ART.width - 2 * MARGIN : undefined).slice(0, art ? 5 : 3).map((line, index) => textLine(line, summary, summaryTop + index * 48)),
    textLine(site, { size: 32, weight: 700, color: COLORS["accent-warm"] }, HEIGHT - MARGIN),
  ].join("")).render().asPng();
}
