import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { HostService, MemorySecretStore } from "../src";
import { cloneFailure, cloneProgress, gitAddress } from "../src/git";
import { EventLog, tempDir } from "./helpers";

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
});

/** A one-commit repository at `<root>/demo.git`, ready to be served as plain files. */
async function servedRepo(): Promise<string> {
  const work = await tempDir("neobot-clone-work-");
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: "ignore" });
  git(work, "init", "-q");
  git(work, "config", "user.email", "test@example.invalid");
  git(work, "config", "user.name", "test");
  git(work, "config", "commit.gpgsign", "false");
  await writeFile(path.join(work, "README.md"), "# Demo\n");
  git(work, "add", ".");
  git(work, "commit", "-qm", "init");
  const root = await tempDir("neobot-clone-served-");
  git(root, "clone", "-q", "--bare", work, "demo.git");
  // Lets git clone over plain HTTP, the "dumb" protocol, from a static file server.
  git(path.join(root, "demo.git"), "update-server-info");
  return root;
}

/** Serves `root` as static files over HTTP; with `hold`, answers nothing and reports each request. */
async function serve(root: string, hold?: () => void): Promise<string> {
  const server = createServer((req, res) => {
    if (hold) {
      hold();
      return;
    }
    const file = path.join(root, decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname));
    if (!file.startsWith(`${root}${path.sep}`)) {
      res.writeHead(404).end();
      return;
    }
    readFile(file).then(
      (data) => res.writeHead(200, { "content-type": "application/octet-stream" }).end(data),
      () => res.writeHead(404).end(),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closers.push(
    () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function setup() {
  const log = new EventLog();
  const host = new HostService({ dataDir: await tempDir("neobot-home-"), secrets: new MemorySecretStore(), emit: log.emit });
  return { host, log, parent: path.join(await tempDir(), "Projects") };
}

describe("cloning a project", () => {
  it("clones a repository into a new folder, reports progress, and adds the project", async () => {
    const { host, log, parent } = await setup();
    const url = await serve(await servedRepo());
    const { project, settings } = await host.cloneProject({ id: "c1", source: `${url}/demo.git`, parent, name: "demo" });
    expect(project.path).toBe(path.join(parent, "demo"));
    expect(await readFile(path.join(project.path, "README.md"), "utf8")).toBe("# Demo\n");
    expect(existsSync(path.join(project.path, ".git"))).toBe(true);
    expect(settings.lastWorkspace).toBe(project.path);
    expect(log.events.some((e) => e.type === "clone_progress" && e.id === "c1")).toBe(true);
  });

  it("refuses local paths, git options and transports that run programs, and an existing folder", async () => {
    const { host, parent } = await setup();
    for (const source of ["/tmp/repo", "file:///tmp/repo", "./repo", "--upload-pack=touch /tmp/x", "ext::sh -c touch% /tmp/x", "https://"]) {
      await expect(host.cloneProject({ id: source, source, parent, name: "x" })).rejects.toThrow(/not a git address/);
    }
    await host.createProject(parent, "taken");
    await expect(host.cloneProject({ id: "c2", source: "owner/repo", parent, name: "taken" })).rejects.toThrow(/already a folder/);
    await expect(host.cloneProject({ id: "c3", source: "owner/repo", parent, name: "a/b" })).rejects.toThrow(/cannot contain/);
  });

  it("says when there is no repository, and leaves no folder behind", async () => {
    const { host, parent } = await setup();
    const url = await serve(await servedRepo());
    await expect(host.cloneProject({ id: "c4", source: `${url}/missing.git`, parent, name: "missing" })).rejects.toThrow(
      /no repository at that address/,
    );
    expect(await readdir(parent)).toEqual([]);
  });

  it("stops a clone when cancelled, removing what it had made", async () => {
    const { host, parent } = await setup();
    let asked: () => void = () => {};
    const reached = new Promise<void>((resolve) => (asked = resolve));
    const url = await serve(await tempDir(), () => asked());
    const cloning = host.cloneProject({ id: "c5", source: `${url}/slow.git`, parent, name: "slow" });
    await reached;
    await host.cancelClone("c5");
    await expect(cloning).rejects.toThrow(/stopped/);
    expect(await readdir(parent)).toEqual([]);
    await host.cancelClone("unknown");
  });
});

describe("git addresses and output", () => {
  it("takes remote addresses and GitHub's owner/repo, and nothing local", () => {
    expect(gitAddress("https://github.com/a/b.git")).toBe("https://github.com/a/b.git");
    expect(gitAddress("git@github.com:a/b.git")).toBe("git@github.com:a/b.git");
    expect(gitAddress("ssh://git@host:2222/a/b")).toBe("ssh://git@host:2222/a/b");
    expect(gitAddress("a/b")).toBe("https://github.com/a/b.git");
    expect(gitAddress("a/b.git")).toBe("https://github.com/a/b.git");
    for (const local of ["/a/b", "../a/b", "C:\\a\\b", "file:///a", "a/b c", "-c x"]) expect(gitAddress(local)).toBeNull();
  });

  it("reads the last progress line and its percentage", () => {
    expect(cloneProgress("Cloning into 'x'...\nremote: Counting objects:  50% (5/10)\rremote: Counting objects: 100% (10/10), done.\nReceiving objects:  37% (37/100)\r")).toEqual({
      text: "Receiving objects:  37% (37/100)",
      percent: 37,
    });
    expect(cloneProgress("Cloning into 'x'...\n")).toEqual({ text: "Cloning into 'x'...", percent: null });
    expect(cloneProgress("\r\n")).toBeNull();
  });

  it("explains the failures people can fix", () => {
    expect(cloneFailure("fatal: could not read Username for 'https://github.com': terminal prompts disabled")).toMatch(/needs a sign-in/);
    expect(cloneFailure("Host key verification failed.\nfatal: Could not read from remote repository.")).toMatch(/SSH key yet/);
    expect(cloneFailure("git@github.com: Permission denied (publickey).")).toMatch(/refused your SSH key/);
    expect(cloneFailure("fatal: unable to access 'https://x/': Could not resolve host: x")).toMatch(/could not be reached/);
    expect(cloneFailure("Cloning into 'x'...\nfatal: something else\n")).toBe("git clone failed: fatal: something else");
  });
});
