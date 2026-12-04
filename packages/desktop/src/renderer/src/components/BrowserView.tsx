import type { WebviewTag } from "electron";
import { ArrowLeft, ArrowRight, Bug, Globe, MousePointerClick, RotateCw, SquareArrowOutUpRight, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { BROWSER_PARTITION } from "../../../shared/ipc";
import { useI18n } from "../i18n";
import { neobot } from "../neobot";
import { normalizeURL } from "../panel";

interface BrowserViewProps {
  /** A page to open; a new nonce opens it again. */
  request: { url: string; nonce: number } | null;
  /** The agent is acting in the page right now. */
  controlled: boolean;
}

/** A small browser for previews. The page runs in a sandboxed <webview> the main process locks down. */
export function BrowserView({ request, controlled }: BrowserViewProps) {
  const { t } = useI18n();
  const view = useRef<WebviewTag | null>(null);
  const ready = useRef(false);
  const pending = useRef<string | null>(null);
  const [url, setUrl] = useState("about:blank");
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [nav, setNav] = useState({ back: false, forward: false });
  const [error, setError] = useState<string | null>(null);

  function go(target: string) {
    setError(null);
    const el = view.current;
    if (el && ready.current) void el.loadURL(target).catch(() => {});
    else pending.current = target;
  }

  useEffect(() => {
    const el = view.current;
    if (!el) return;
    const sync = () => {
      setNav({ back: el.canGoBack(), forward: el.canGoForward() });
    };
    const onReady = () => {
      if (ready.current) return;
      ready.current = true;
      void neobot.browserAttach(el.getWebContentsId()).catch(() => {});
      if (pending.current) {
        const target = pending.current;
        pending.current = null;
        void el.loadURL(target).catch(() => {});
      }
    };
    const onNavigate = (e: Event) => {
      const next = (e as Event & { url: string }).url;
      setUrl(next);
      setInput(next === "about:blank" ? "" : next);
      sync();
    };
    const onInPage = (e: Event) => {
      if ((e as Event & { isMainFrame: boolean }).isMainFrame) onNavigate(e);
    };
    const onStart = () => setLoading(true);
    const onStop = () => {
      setLoading(false);
      sync();
    };
    const onFail = (e: Event) => {
      const fail = e as Event & { errorCode: number; errorDescription: string; isMainFrame: boolean };
      // -3 is ERR_ABORTED: a navigation replaced by another, not a failure.
      if (fail.isMainFrame && fail.errorCode !== -3) setError(fail.errorDescription || String(fail.errorCode));
    };
    el.addEventListener("dom-ready", onReady);
    el.addEventListener("did-navigate", onNavigate);
    el.addEventListener("did-navigate-in-page", onInPage);
    el.addEventListener("did-start-loading", onStart);
    el.addEventListener("did-stop-loading", onStop);
    el.addEventListener("did-fail-load", onFail);
    return () => {
      el.removeEventListener("dom-ready", onReady);
      el.removeEventListener("did-navigate", onNavigate);
      el.removeEventListener("did-navigate-in-page", onInPage);
      el.removeEventListener("did-start-loading", onStart);
      el.removeEventListener("did-stop-loading", onStop);
      el.removeEventListener("did-fail-load", onFail);
    };
  }, []);

  useEffect(() => {
    if (request) go(request.url);
  }, [request]);

  const blank = url === "about:blank" || url === "";
  const el = () => (ready.current ? view.current : null);
  return (
    <div className={`browser ${controlled ? "controlled" : ""}`}>
      <div className="browser-toolbar">
        <button type="button" className="icon-button small" disabled={!nav.back} onClick={() => el()?.goBack()} aria-label={t("browser.back")} title={t("browser.back")}>
          <ArrowLeft size={15} />
        </button>
        <button
          type="button"
          className="icon-button small"
          disabled={!nav.forward}
          onClick={() => el()?.goForward()}
          aria-label={t("browser.forward")}
          title={t("browser.forward")}
        >
          <ArrowRight size={15} />
        </button>
        <button
          type="button"
          className="icon-button small"
          disabled={blank}
          onClick={() => (loading ? el()?.stop() : el()?.reload())}
          aria-label={loading ? t("browser.stop") : t("browser.reload")}
          title={loading ? t("browser.stop") : t("browser.reload")}
        >
          {loading ? <X size={15} /> : <RotateCw size={14} />}
        </button>
        <form
          className="address"
          onSubmit={(e) => {
            e.preventDefault();
            const target = normalizeURL(input);
            if (target) go(target);
          }}
        >
          <Globe size={13} className="address-icon" />
          <input
            className="address-input"
            name="address"
            value={input}
            placeholder={t("browser.placeholder")}
            spellCheck={false}
            onChange={(e) => setInput(e.target.value)}
            onFocus={(e) => e.target.select()}
            aria-label={t("browser.placeholder")}
          />
          {loading && <span className="address-progress" />}
        </form>
        {controlled && (
          <span className="browser-controlled" role="status">
            <MousePointerClick size={13} />
            {t("browser.controlled")}
          </span>
        )}
        <button
          type="button"
          className="icon-button small"
          disabled={blank}
          onClick={() => el()?.openDevTools()}
          aria-label={t("browser.devtools")}
          title={t("browser.devtools")}
        >
          <Bug size={14} />
        </button>
        <button
          type="button"
          className="icon-button small"
          disabled={!/^https?:/i.test(url)}
          onClick={() => void neobot.openExternal(url)}
          aria-label={t("browser.external")}
          title={t("browser.external")}
        >
          <SquareArrowOutUpRight size={14} />
        </button>
      </div>
      <div className="browser-body">
        <webview
          ref={view as never}
          className="webview"
          src="about:blank"
          partition={BROWSER_PARTITION}
          // Electron reads the attribute when the guest attaches; React's typing wants a boolean it would drop.
          {...({ allowpopups: "true" } as object)}
        />
        {blank && !error && (
          <div className="browser-empty">
            <Globe size={28} />
            <p>{t("browser.empty")}</p>
            <p className="faint">{t("browser.emptyHint")}</p>
          </div>
        )}
        {error && (
          <div className="browser-empty">
            <p className="error-text">{t("browser.failed", { detail: error })}</p>
          </div>
        )}
      </div>
    </div>
  );
}
