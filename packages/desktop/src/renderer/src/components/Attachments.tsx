import type { MessageAttachment } from "@neobot/protocol";
import { BookOpen, Blocks, File, Folder, Image, Plug } from "lucide-react";
import { splitMentions } from "../composer";
import { usePanel } from "../panel";

const ICONS = { image: Image, file: File, folder: Folder, skill: BookOpen, connector: Plug, plugin: Blocks } as const;

export function AttachmentIcon({ kind, size }: { kind: MessageAttachment["kind"]; size: number }) {
  const Icon = ICONS[kind];
  return <Icon size={size} className="attachment-icon" />;
}

/** A sent message's words, with what it mentions drawn as the chips they were in the box. */
export function MessageText({ text, items }: { text: string; items: MessageAttachment[] }) {
  return (
    <>
      {splitMentions(text, items).map((part, i) =>
        typeof part === "string" ? (
          part
        ) : (
          <span key={i} className={`mention ${part.kind}`} title={part.path ?? part.name}>
            <AttachmentIcon kind={part.kind} size={13} />
            <span className="mention-name">{part.name}</span>
          </span>
        ),
      )}
    </>
  );
}

/**
 * What a sent message carried: pictures as thumbnails, everything else as a labelled chip.
 * What the text itself mentions is already a chip there and is left out here.
 */
export function MessageAttachments({ items, text }: { items: MessageAttachment[]; text: string }) {
  const panel = usePanel();
  const mentioned = new Set(splitMentions(text, items).filter((part) => typeof part !== "string"));
  const pictures = items.filter((item) => item.kind === "image" && item.dataUrl);
  const others = items.filter((item) => !(item.kind === "image" && item.dataUrl) && !mentioned.has(item));
  if (pictures.length + others.length === 0) return null;
  return (
    <div className="message-attachments">
      {pictures.length > 0 && (
        <div className="message-pictures">
          {pictures.map((item, i) => (
            <img key={`${item.name}-${i}`} src={item.dataUrl} alt={item.name} title={item.name} />
          ))}
        </div>
      )}
      {others.length > 0 && (
        <div className="message-chips">
          {others.map((item, i) => {
            // A file inside the project opens in the Files panel; its path there is relative.
            const opens = item.kind === "file" && item.path !== undefined && !item.path.startsWith("/");
            const body = (
              <>
                <AttachmentIcon kind={item.kind} size={14} />
                <span className="attachment-name">{item.name}</span>
              </>
            );
            return opens ? (
              <button key={`${item.kind}-${item.name}-${i}`} type="button" className={`attachment-chip sent ${item.kind}`} title={item.path} onClick={() => panel.openFile(item.path ?? "")}>
                {body}
              </button>
            ) : (
              <span key={`${item.kind}-${item.name}-${i}`} className={`attachment-chip sent ${item.kind}`} title={item.path ?? item.name}>
                {body}
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}
