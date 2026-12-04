import { describe, expect, it } from "vitest";
import { ancestorsOf, filePathFromHref, fullPath, relativeTo } from "../src/renderer/src/panel";

describe("filePathFromHref", () => {
  it("reads relative and absolute paths and file URLs, without anchors or queries", () => {
    expect(filePathFromHref("index.html")).toBe("index.html");
    expect(filePathFromHref("docs/My%20Page.html#intro")).toBe("docs/My Page.html");
    expect(filePathFromHref("/Users/me/site/index.html?v=2")).toBe("/Users/me/site/index.html");
    expect(filePathFromHref("file:///Users/me/My%20Site/index.html#top")).toBe("/Users/me/My Site/index.html");
    expect(filePathFromHref("bad%E0%A4%A.html")).toBe("bad%E0%A4%A.html");
  });

  it("leaves web addresses, other schemes and bare anchors alone", () => {
    expect(filePathFromHref("https://example.com/a.html")).toBeNull();
    expect(filePathFromHref("mailto:someone@example.com")).toBeNull();
    expect(filePathFromHref("#section")).toBeNull();
    expect(filePathFromHref("?q=1")).toBeNull();
  });
});

describe("relativeTo", () => {
  it("makes paths inside the folder relative and leaves the rest", () => {
    expect(relativeTo("/Users/me/site", "/Users/me/site/pages/a.html")).toBe("pages/a.html");
    expect(relativeTo("/Users/me/site", "/Users/me/site-old/a.html")).toBe("/Users/me/site-old/a.html");
    expect(relativeTo("/Users/me/site", "pages/a.html")).toBe("pages/a.html");
    expect(relativeTo(null, "/tmp/a.html")).toBe("/tmp/a.html");
  });
});

describe("ancestorsOf", () => {
  it("lists the folders holding a project path, outermost first", () => {
    expect(ancestorsOf("skills/papercraft/SKILL.md")).toEqual(["skills", "skills/papercraft"]);
    expect(ancestorsOf("README.md")).toEqual([]);
    expect(ancestorsOf("")).toEqual([]);
  });

  it("has none for a path outside the project", () => {
    expect(ancestorsOf("/tmp/a/b.html")).toEqual([]);
    expect(ancestorsOf("../other/a.md")).toEqual([]);
  });
});

describe("fullPath", () => {
  it("joins a project path to its folder with the system's separator", () => {
    expect(fullPath("/Users/me/site", "pages/a.html", "darwin")).toBe("/Users/me/site/pages/a.html");
    expect(fullPath("/Users/me/site", "", "darwin")).toBe("/Users/me/site");
    expect(fullPath("C:\\site", "pages/a.html", "win32")).toBe("C:\\site\\pages\\a.html");
    expect(fullPath("/Users/me/site", "/tmp/a.html", "darwin")).toBe("/tmp/a.html");
  });
});
