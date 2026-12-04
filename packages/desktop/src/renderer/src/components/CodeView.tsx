import { useMemo } from "react";
import { highlight } from "../highlight";

/** Read-only source with line numbers; highlighted when the language is known. */
export function CodeView({ code, language }: { code: string; language: string | null }) {
  const html = useMemo(() => highlight(code, language), [code, language]);
  const count = code.endsWith("\n") ? code.split("\n").length - 1 : code.split("\n").length;
  const gutter = useMemo(() => Array.from({ length: Math.max(count, 1) }, (_, i) => i + 1).join("\n"), [count]);
  return (
    <div className="code-view">
      <pre className="code-gutter" aria-hidden="true">
        {gutter}
      </pre>
      {html === null ? (
        <pre className="code-text">{code}</pre>
      ) : (
        <pre className="code-text hljs">
          {/* highlight.js escapes the source it is given. */}
          <code dangerouslySetInnerHTML={{ __html: html }} />
        </pre>
      )}
    </div>
  );
}
