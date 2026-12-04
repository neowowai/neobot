import { describe, expect, it } from "vitest";
import { joinCommandLine, rowsToRecord, splitCommandLine } from "../src/renderer/src/customize";

describe("splitCommandLine", () => {
  it("splits on whitespace and honours quotes and backslashes", () => {
    expect(splitCommandLine("npx -y @scope/server  ~/My\\ Docs")).toEqual(["npx", "-y", "@scope/server", "~/My Docs"]);
    expect(splitCommandLine(`uvx "mcp server" 'it''s' --flag=""`)).toEqual(["uvx", "mcp server", "its", "--flag="]);
    expect(splitCommandLine(`node "a \\"quoted\\" word"`)).toEqual(["node", 'a "quoted" word']);
    expect(splitCommandLine("   ")).toEqual([]);
  });

  it("reads back what joinCommandLine writes", () => {
    const words = ["/Applications/My App/bin/server", "--name", "it's", "", "plain-word"];
    expect(joinCommandLine(words)).toBe(`'/Applications/My App/bin/server' --name 'it'\\''s' '' plain-word`);
    expect(splitCommandLine(joinCommandLine(words))).toEqual(words);
  });
});

describe("rowsToRecord", () => {
  it("keeps a saved value when its field is left blank and drops rows without a name", () => {
    expect(
      rowsToRecord([
        { key: "TOKEN", value: "", saved: true },
        { key: " NEW ", value: "abc", saved: false },
        { key: "EMPTY", value: "", saved: false },
        { key: "", value: "orphan", saved: false },
      ]),
    ).toEqual({ TOKEN: null, NEW: "abc", EMPTY: "" });
  });
});
