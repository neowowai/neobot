import { mkdir, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";

const TYPES = {
  images: [".jpg", ".jpeg", ".png", ".gif", ".webp", ".heic"],
  documents: [".pdf", ".doc", ".docx", ".txt", ".md", ".xlsx", ".pptx"],
  audio: [".mp3", ".wav", ".flac", ".m4a"],
  video: [".mp4", ".mov", ".mkv"],
  archives: [".zip", ".tar", ".gz", ".7z"],
};
const UNDO_FILE = ".tidyx-undo.json";

function bucket(name, info, by) {
  if (by === "month") return info.mtime.toISOString().slice(0, 7);
  if (by === "size") return info.size < 1e6 ? "small" : info.size < 1e8 ? "medium" : "large";
  const ext = path.extname(name).toLowerCase();
  return Object.keys(TYPES).find((type) => TYPES[type].includes(ext)) ?? "other";
}

export async function sort(folder, { by = "type", dryRun = false } = {}) {
  const moves = [];
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (!entry.isFile() || entry.name.startsWith(".")) continue;
    const from = path.join(folder, entry.name);
    const to = path.join(folder, bucket(entry.name, await stat(from), by), entry.name);
    moves.push({ from, to });
  }
  if (dryRun) return moves;
  for (const { from, to } of moves) {
    await mkdir(path.dirname(to), { recursive: true });
    await rename(from, to);
  }
  await writeFile(path.join(folder, UNDO_FILE), JSON.stringify(moves));
  return moves;
}

export async function undo(folder) {
  const moves = JSON.parse(await readFile(path.join(folder, UNDO_FILE), "utf8"));
  for (const { from, to } of moves) await rename(to, from);
  return moves.length;
}
