import { describe, expect, it } from "vitest";
import { formatCost, formatTokens, imagePlan, type Mention, mentionQueryAt, mentionToken, splitMentions, toExtras } from "../src/renderer/src/composer";

describe("typing an @ mention", () => {
  it("finds the token at the caret", () => {
    expect(mentionQueryAt("@", 1)).toEqual({ start: 0, query: "" });
    expect(mentionQueryAt("look at @src/ap", 15)).toEqual({ start: 8, query: "src/ap" });
    expect(mentionQueryAt("look at @src/app.ts now", 12)).toEqual({ start: 8, query: "src" });
    expect(mentionQueryAt("（@re", 4)).toEqual({ start: 1, query: "re" });
    expect(mentionQueryAt("看看@src", 6)).toEqual({ start: 2, query: "src" });
  });

  it("is not fooled by an e-mail address, a finished token, or an @ further back", () => {
    expect(mentionQueryAt("mail me@example.com", 19)).toBeNull();
    expect(mentionQueryAt("@release then", 13)).toBeNull();
    expect(mentionQueryAt("no token here", 5)).toBeNull();
    expect(mentionQueryAt("@a b", 4)).toBeNull();
  });
});

describe("what goes with a message", () => {
  const mention = (token: string): Mention => ({ token, input: { kind: "skill", name: token.slice(1) }, shown: { kind: "skill", name: token.slice(1) } });

  it("draws a sent message's mentions as chips, the longest token first", () => {
    const app = { kind: "file" as const, name: "app.ts", path: "src/app.ts" };
    const appx = { kind: "file" as const, name: "app.tsx", path: "src/app.tsx" };
    const release = { kind: "skill" as const, name: "release" };
    expect(mentionToken(app)).toBe("@src/app.ts");
    expect(mentionToken(release)).toBe("@release");
    expect(splitMentions("ship @src/app.tsx and @src/app.ts with @release!", [app, appx, release])).toEqual([
      "ship ",
      appx,
      " and ",
      app,
      " with ",
      release,
      "!",
    ]);
    expect(splitMentions("mail me@release.dev, no @mention here", [release])).toEqual(["mail me@release.dev, no @mention here"]);
    expect(splitMentions("看看@release", [release])).toEqual(["看看", release]);
    expect(splitMentions("plain", [])).toEqual(["plain"]);
  });

  it("gives the host the inputs and the window what to show", () => {
    const draft = { id: "1", input: { kind: "path" as const, path: "/tmp/a.pdf" }, shown: { kind: "file" as const, name: "a.pdf", path: "/tmp/a.pdf" } };
    expect(toExtras([draft], [mention("@release")])).toEqual({
      extras: { attachments: [{ kind: "path", path: "/tmp/a.pdf" }], mentions: [{ kind: "skill", name: "release" }] },
      shown: [
        { kind: "file", name: "a.pdf", path: "/tmp/a.pdf" },
        { kind: "skill", name: "release" },
      ],
    });
  });
});

describe("sizing a picture for the model", () => {
  it("keeps a small picture of a type the APIs take as it is", () => {
    expect(imagePlan("image/png", 200_000, 800, 600)).toEqual({ keep: true });
  });

  it("scales down a large one, and re-encodes one that is too heavy or of another type", () => {
    expect(imagePlan("image/jpeg", 9_000_000, 4032, 3024)).toEqual({ keep: false, width: 1568, height: 1176 });
    expect(imagePlan("image/png", 6_000_000, 1000, 500)).toEqual({ keep: false, width: 1000, height: 500 });
    expect(imagePlan("image/bmp", 100_000, 640, 480)).toEqual({ keep: false, width: 640, height: 480 });
  });
});

describe("formatTokens", () => {
  it("writes a token count the short way", () => {
    expect([0, 950, 1_280, 84_400, 128_000, 1_000_000, 1_250_000].map(formatTokens)).toEqual(["0", "950", "1K", "84K", "128K", "1M", "1.3M"]);
  });
});

describe("formatCost", () => {
  it("writes dollars to the cent, and to a tenth of a cent below one", () => {
    expect([0, 0.004, 0.0096, 0.42, 12.3, 1234.567].map(formatCost)).toEqual(["$0.00", "$0.004", "$0.010", "$0.42", "$12.30", "$1234.57"]);
  });
});
