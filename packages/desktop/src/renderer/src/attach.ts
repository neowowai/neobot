import { type Draft, imagePlan, isSendableImage } from "./composer";
import { neobot } from "./neobot";

function dataURL(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("The file could not be read."));
    reader.readAsDataURL(blob);
  });
}

/** A picture as the model takes it: the file itself when it is small enough, else a scaled-down JPEG. */
async function preparePicture(file: File): Promise<{ mediaType: "image/png" | "image/jpeg" | "image/gif" | "image/webp"; url: string } | null> {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return null;
  try {
    const plan = imagePlan(file.type, file.size, bitmap.width, bitmap.height);
    if (plan.keep && isSendableImage(file.type)) return { mediaType: file.type, url: await dataURL(file) };
    if (plan.keep) return null;
    const canvas = document.createElement("canvas");
    canvas.width = plan.width;
    canvas.height = plan.height;
    const context = canvas.getContext("2d");
    if (!context) return null;
    // JPEG has no transparency; see-through parts would come out black.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, plan.width, plan.height);
    context.drawImage(bitmap, 0, 0, plan.width, plan.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    return blob ? { mediaType: "image/jpeg", url: await dataURL(blob) } : null;
  } finally {
    bitmap.close();
  }
}

/**
 * What a dropped, pasted or picked file becomes in the box: a picture the model looks at, or a
 * file or folder it is pointed to. Null for something that is neither a picture nor on disk.
 */
export async function draftFromFile(file: File, isFolder: boolean): Promise<Draft | null> {
  const path = neobot.pathForFile(file);
  const id = crypto.randomUUID();
  if (!isFolder && file.type.startsWith("image/")) {
    const picture = await preparePicture(file);
    if (picture) {
      const name = file.name || "image.png";
      const data = picture.url.slice(picture.url.indexOf(",") + 1);
      return {
        id,
        input: { kind: "image", name, mediaType: picture.mediaType, data, ...(path ? { path } : {}) },
        shown: { kind: "image", name, dataUrl: picture.url, ...(path ? { path } : {}) },
      };
    }
  }
  if (!path) return null;
  return { id, input: { kind: "path", path }, shown: { kind: isFolder ? "folder" : "file", name: file.name, path } };
}

/** The files of a drop or a paste, with whether each is a folder. */
export function filesOf(transfer: DataTransfer | null): { file: File; isFolder: boolean }[] {
  if (!transfer) return [];
  const found: { file: File; isFolder: boolean }[] = [];
  for (const item of transfer.items) {
    if (item.kind !== "file") continue;
    const file = item.getAsFile();
    if (file) found.push({ file, isFolder: item.webkitGetAsEntry()?.isDirectory === true });
  }
  return found;
}
