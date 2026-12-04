import { DEFAULT_SIDEBAR, type Project, type SessionSummary, type SidebarSettings } from "@neobot/protocol";
import { describe, expect, it } from "vitest";
import { arrangeSessions, folderLabels, listProjects, moveToSection, projectLabel, repoFolderName } from "../src/renderer/src/sidebar";
import { tildePath } from "../src/renderer/src/state";

function session(id: string, workspace: string, updated: string, created = updated): SessionSummary {
  return { id, title: id, workspace, createdAt: `2026-11-${created}T10:00:00.000Z`, updatedAt: `2026-11-${updated}T10:00:00.000Z` };
}

const sessions = [
  session("a1", "/code/app", "20"),
  session("b1", "/code/blog", "29", "01"),
  session("a2", "/code/app", "28", "27"),
  session("b2", "/code/blog", "10"),
];

const options = { dayLabel: (iso: string) => (iso >= "2026-11-28" ? "recent" : "older"), expanded: new Set<string>() };
const prefs = (patch: Partial<SidebarSettings> = {}): SidebarSettings => ({ ...DEFAULT_SIDEBAR, limit: null, ...patch });
const shape = (groups: ReturnType<typeof arrangeSessions>) => groups.map((g) => [g.label, g.sessions.map((s) => s.id), g.hidden]);

describe("arrangeSessions", () => {
  it("groups by folder, the most recently active folder first", () => {
    expect(shape(arrangeSessions(sessions, prefs(), options))).toEqual([
      ["blog", ["b1", "b2"], 0],
      ["app", ["a2", "a1"], 0],
    ]);
  });

  it("sorts by creation time when asked", () => {
    expect(shape(arrangeSessions(sessions, prefs({ sortBy: "created" }), options))).toEqual([
      ["app", ["a2", "a1"], 0],
      ["blog", ["b2", "b1"], 0],
    ]);
  });

  it("groups by date, or not at all", () => {
    expect(shape(arrangeSessions(sessions, prefs({ groupBy: "date" }), options))).toEqual([
      ["recent", ["b1", "a2"], 0],
      ["older", ["a1", "b2"], 0],
    ]);
    expect(shape(arrangeSessions(sessions, prefs({ groupBy: "none" }), options))).toEqual([["", ["b1", "a2", "a1", "b2"], 0]]);
  });

  it("lists a task in a section only there, and keeps empty sections", () => {
    const sections = [
      { id: "s1", name: "Release", sessionIds: ["a1", "missing", "b2"] },
      { id: "s2", name: "Later", sessionIds: ["a1"] },
    ];
    expect(shape(arrangeSessions(sessions, prefs({ sections }), options))).toEqual([
      ["Release", ["a1", "b2"], 0],
      ["Later", [], 0],
      ["blog", ["b1"], 0],
      ["app", ["a2"], 0],
    ]);
  });

  it("limits each group, unless expanded, and keeps the open task visible", () => {
    const many = Array.from({ length: 7 }, (_, i) => session(`t${i}`, "/code/app", String(20 - i)));
    expect(shape(arrangeSessions(many, prefs({ limit: 5 }), options))).toEqual([["app", ["t0", "t1", "t2", "t3", "t4"], 2]]);
    expect(shape(arrangeSessions(many, prefs({ limit: 5 }), { ...options, keepVisible: "t6" }))).toEqual([
      ["app", ["t0", "t1", "t2", "t3", "t4", "t6"], 1],
    ]);
    expect(arrangeSessions(many, prefs({ limit: 5 }), { ...options, expanded: new Set(["folder:/code/app"]) })[0]?.hidden).toBe(0);
    expect(arrangeSessions(many, prefs({ limit: 5 }), { ...options, expanded: "all" })[0]?.hidden).toBe(0);
  });
});

describe("projects in the sidebar", () => {
  const project = (path: string, opened: string, patch: Partial<Project> = {}): Project => ({
    path,
    name: null,
    openedAt: `2026-11-${opened}T10:00:00.000Z`,
    hidden: false,
    ...patch,
  });

  it("lists a project without tasks, placed by when it was added against the folders' newest tasks", () => {
    const projects = [project("/code/new", "30"), project("/code/old", "01"), project("/code/app", "01")];
    expect(shape(arrangeSessions(sessions, prefs(), { ...options, projects }))).toEqual([
      ["new", [], 0],
      ["blog", ["b1", "b2"], 0],
      ["app", ["a2", "a1"], 0],
      ["old", [], 0],
    ]);
  });

  it("uses the project's own name, and leaves a hidden project out with its tasks, also from sections and dates", () => {
    const projects = [project("/code/app", "01", { name: "Website" }), project("/code/blog", "01", { hidden: true })];
    const sections = [{ id: "s1", name: "Release", sessionIds: ["b1", "a1"] }];
    expect(shape(arrangeSessions(sessions, prefs({ sections }), { ...options, projects }))).toEqual([
      ["Release", ["a1"], 0],
      ["Website", ["a2"], 0],
    ]);
    expect(shape(arrangeSessions(sessions, prefs({ groupBy: "none" }), { ...options, projects }))).toEqual([["", ["a2", "a1"], 0]]);
    expect(projectLabel(projects, "/code/app")).toBe("Website");
    expect(projectLabel(projects, "/code/blog")).toBe("blog");
  });

  it("offers the projects and the folders of older tasks for a new task, most recently active first", () => {
    const projects = [project("/code/new", "30"), project("/code/blog", "01", { hidden: true }), project("/x/app", "02")];
    expect(listProjects(sessions, projects)).toEqual([
      { path: "/code/new", label: "new" },
      { path: "/code/app", label: "code/app" },
      { path: "/x/app", label: "x/app" },
    ]);
  });
});

describe("repoFolderName", () => {
  it("names the clone as git would, from any form of address", () => {
    expect(repoFolderName("https://github.com/owner/repo.git")).toBe("repo");
    expect(repoFolderName("https://gitlab.example.com/group/sub/tool/")).toBe("tool");
    expect(repoFolderName("git@github.com:owner/repo.git")).toBe("repo");
    expect(repoFolderName("ssh://git@host:2222/srv/app.git")).toBe("app");
    expect(repoFolderName("  owner/Site.GIT ")).toBe("Site");
    expect(repoFolderName("https://host/repo.git?ref=main")).toBe("repo");
    expect(repoFolderName("")).toBe("");
  });
});

describe("tildePath", () => {
  it("shows the home folder as ~, and only at a folder boundary", () => {
    expect(tildePath("/Users/kim/Documents/NeoBot", "/Users/kim")).toBe("~/Documents/NeoBot");
    expect(tildePath("/Users/kim", "/Users/kim")).toBe("~");
    expect(tildePath("/Users/kimberly/app", "/Users/kim")).toBe("/Users/kimberly/app");
    expect(tildePath("C:\\Users\\kim\\app", "C:\\Users\\kim")).toBe("~\\app");
  });
});

describe("archived tasks", () => {
  const withArchived = [...sessions, { ...session("z1", "/code/app", "30"), archived: true }, { ...session("z2", "/code/zoo", "05"), archived: true }];

  it("are left out, and their folder with them when it has nothing else", () => {
    expect(shape(arrangeSessions(withArchived, prefs(), options))).toEqual([
      ["blog", ["b1", "b2"], 0],
      ["app", ["a2", "a1"], 0],
    ]);
  });

  it("are listed last, newest first, when asked for, and not under a section they were in", () => {
    const sections = [{ id: "s1", name: "Release", sessionIds: ["z1", "a1"] }];
    expect(shape(arrangeSessions(withArchived, prefs({ sections }), { ...options, archivedLabel: "Archived" }))).toEqual([
      ["Release", ["a1"], 0],
      ["blog", ["b1", "b2"], 0],
      ["app", ["a2"], 0],
      ["Archived", ["z1", "z2"], 0],
    ]);
  });
});

describe("folderLabels", () => {
  it("adds the parent folder when two folders share a name", () => {
    expect(folderLabels(["/a/web", "/b/web", "/c/api"])).toEqual(
      new Map([
        ["/a/web", "a/web"],
        ["/b/web", "b/web"],
        ["/c/api", "api"],
      ]),
    );
  });
});

describe("moveToSection", () => {
  it("moves a task into one section and out of the others", () => {
    const start = prefs({ sections: [
      { id: "s1", name: "One", sessionIds: ["x", "y"] },
      { id: "s2", name: "Two", sessionIds: [] },
    ] });
    expect(moveToSection(start, "x", "s2").sections.map((s) => s.sessionIds)).toEqual([["y"], ["x"]]);
    expect(moveToSection(start, "x", null).sections.map((s) => s.sessionIds)).toEqual([["y"], []]);
  });
});
