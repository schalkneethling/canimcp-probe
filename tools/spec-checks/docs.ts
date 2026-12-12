import { readFileSync } from "node:fs";

const docsDir = new URL("../../docs/", import.meta.url);

/** Reads a file under the repository's docs/ folder. */
export function readDoc(name: string): string {
  return readFileSync(new URL(name, docsDir), "utf8");
}

/** The text of a `## ` section, from its heading up to the next `## ` heading. */
export function section(markdown: string, headingStart: string): string {
  const lines = markdown.split("\n");
  const start = lines.findIndex((line) => line.startsWith(`## ${headingStart}`));
  if (start === -1) throw new Error(`No "## ${headingStart}" heading`);
  const end = lines.findIndex((line, index) => index > start && line.startsWith("## "));
  return lines.slice(start, end === -1 ? undefined : end).join("\n");
}

/** The first paragraph after a heading line, skipping blank lines. */
export function firstParagraph(sectionText: string): string {
  const [, ...rest] = sectionText.split("\n");
  const body = rest.join("\n").trim();
  return body.split("\n\n")[0] ?? "";
}

/** The numbered list items ("1. **Title.** ...") of a section, in order. */
export function numberedItems(text: string): string[] {
  return text
    .split("\n")
    .filter((line) => /^\d+\. \*\*/.test(line))
    .map((line) => line.replace(/^\d+\. /, ""));
}

/**
 * The rows of every Markdown table in `text`, as trimmed cell values, header rows included and
 * separator rows (`| --- |`) left out. Trimming makes the result independent of the column padding
 * a formatter adds. Cells are split on `|`, so a cell must not contain a literal pipe.
 */
export function tableRows(text: string): string[][] {
  return text
    .split("\n")
    .filter((line) => line.trimStart().startsWith("|"))
    .map((line) =>
      line
        .trim()
        .replace(/^\||\|$/g, "")
        .split("|")
        .map((cell) => cell.trim()),
    )
    .filter((cells) => !cells.every((cell) => /^:?-+:?$/.test(cell)));
}

/** JSON with object keys sorted at every depth, no whitespace. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
