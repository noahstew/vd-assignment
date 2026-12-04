import { describe, expect, it } from "vitest";
import { replyBlocks } from "../client/src/replyBlocks.js";

describe("replyBlocks", () => {
  it("returns plain text unchanged as one block", () => {
    expect(replyBlocks("Hello\n\n- one\n- two")).toEqual([{ type: "text", text: "Hello\n\n- one\n- two" }]);
  });

  it("splits out a markdown table between text", () => {
    const reply = [
      "**SUVs available within your budget:**",
      "",
      "| Stock # | Make | Model | Year | Km | Price |",
      "|---------|------|-------|------|-----|-------|",
      "| STK-1030 | Mazda | CX-5 | 2017 | 160,700 | $15,995 |",
      "| STK-1032 | Ford | Escape | 2019 | 160,800 | $15,995 |",
      "",
      "Would you like to see more?",
    ].join("\n");
    expect(replyBlocks(reply)).toEqual([
      { type: "text", text: "**SUVs available within your budget:**" },
      {
        type: "table",
        header: ["Stock #", "Make", "Model", "Year", "Km", "Price"],
        rows: [
          ["STK-1030", "Mazda", "CX-5", "2017", "160,700", "$15,995"],
          ["STK-1032", "Ford", "Escape", "2019", "160,800", "$15,995"],
        ],
      },
      { type: "text", text: "Would you like to see more?" },
    ]);
  });

  it("accepts alignment colons and spaces in the separator", () => {
    expect(replyBlocks("| A | B |\n| :--- | ---: |\n| 1 | 2 |")).toEqual([{ type: "table", header: ["A", "B"], rows: [["1", "2"]] }]);
  });

  it("pads short rows and drops extra cells to match the header", () => {
    expect(replyBlocks("| A | B |\n|---|---|\n| 1 |\n| 1 | 2 | 3 |")).toEqual([
      { type: "table", header: ["A", "B"], rows: [["1", ""], ["1", "2"]] },
    ]);
  });

  it("leaves pipe lines without a separator row as text", () => {
    expect(replyBlocks("| not | a table |\n| just | pipes |")).toEqual([{ type: "text", text: "| not | a table |\n| just | pipes |" }]);
  });

  it("handles a table at the very end with no rows", () => {
    expect(replyBlocks("Intro\n| A | B |\n|---|---|")).toEqual([
      { type: "text", text: "Intro" },
      { type: "table", header: ["A", "B"], rows: [] },
    ]);
  });
});
