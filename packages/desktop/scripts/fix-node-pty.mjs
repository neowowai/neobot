// node-pty 1.1.0 publishes its prebuilt macOS spawn-helper without the execute bit and sets it
// in an install script, which pnpm does not run. Without it every terminal fails to start with
// "posix_spawnp failed". The file is replaced by an executable copy rather than chmod-ed in
// place, so the copy pnpm shares between projects is left alone.
import { chmod, copyFile, rename, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";

let root;
try {
  root = path.dirname(createRequire(import.meta.url).resolve("node-pty/package.json"));
} catch {
  process.exit(0);
}
for (const platform of ["darwin-arm64", "darwin-x64"]) {
  const helper = path.join(root, "prebuilds", platform, "spawn-helper");
  const info = await stat(helper).catch(() => null);
  if (!info || (info.mode & 0o111) !== 0) continue;
  const temp = `${helper}.${process.pid}.tmp`;
  await copyFile(helper, temp);
  await chmod(temp, 0o755);
  await rename(temp, helper);
}
