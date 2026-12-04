// Splits a model reply into plain-text runs and markdown tables, so tables can be shown as tables.
// Nothing here produces HTML: the UI renders each block as React text nodes.

export type ReplyBlock = { type: "text"; text: string } | { type: "table"; header: string[]; rows: string[][] };

const isTableLine = (line: string) => /^\s*\|.*\|\s*$/.test(line);
// e.g. "|---|:--:|---|" or "| --- | --- |"
const isSeparatorLine = (line: string) => /^\s*\|(\s*:?-+:?\s*\|)+\s*$/.test(line);

const cellsOf = (line: string) =>
  line
    .trim()
    .slice(1, -1)
    .split("|")
    .map((cell) => cell.trim());

export function replyBlocks(reply: string): ReplyBlock[] {
  const lines = reply.split("\n");
  const blocks: ReplyBlock[] = [];
  let text: string[] = [];

  const flushText = () => {
    // Trim the blank lines that separated the text from a table; keep the text's own line breaks.
    const joined = text.join("\n").replace(/^\n+|\n+$/g, "");
    if (joined) blocks.push({ type: "text", text: joined });
    text = [];
  };

  for (let i = 0; i < lines.length; ) {
    const header = lines[i] ?? "";
    const separator = lines[i + 1] ?? "";
    if (isTableLine(header) && isSeparatorLine(separator)) {
      const headerCells = cellsOf(header);
      const rows: string[][] = [];
      let j = i + 2;
      for (; j < lines.length && isTableLine(lines[j] ?? ""); j++) {
        const cells = cellsOf(lines[j] ?? "");
        // Pad or cut to the header's width so every row lines up.
        rows.push(headerCells.map((_, column) => cells[column] ?? ""));
      }
      flushText();
      blocks.push({ type: "table", header: headerCells, rows });
      i = j;
    } else {
      text.push(header);
      i++;
    }
  }
  flushText();
  return blocks;
}
