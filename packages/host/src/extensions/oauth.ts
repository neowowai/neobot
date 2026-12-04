import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { OAuthClientProvider, OAuthDiscoveryState } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";

/** A connector's OAuth sign-in, kept encrypted in the secret store. */
export interface OAuthState {
  /** The loopback address the client was registered with. */
  redirectUrl?: string;
  client?: OAuthClientInformationMixed;
  tokens?: OAuthTokens;
  verifier?: string;
  discovery?: OAuthDiscoveryState;
}

export interface OAuthStore {
  load(): Promise<OAuthState>;
  save(state: OAuthState): Promise<void>;
}

/** The server wants the user to sign in, and this connection may not ask them. Callers word it for their reader. */
export class SignInRequired extends Error {
  constructor() {
    super("The server asks for a sign-in.");
  }
}

/** The SDK reads this as a non-interactive (client credentials) client when no redirect URL is given. */
const UNUSED_REDIRECT = "http://127.0.0.1/callback";

/**
 * A connector's side of OAuth for the SDK. Without `ask`, it only uses and refreshes a
 * sign-in the user already made: it neither registers a client nor opens a browser.
 */
export class ConnectorOAuth implements OAuthClientProvider {
  constructor(
    private readonly store: OAuthStore,
    private readonly ask?: { redirectUrl: string; state: string; open(url: URL): Promise<void> },
    private readonly savedRedirect?: string,
  ) {}

  get redirectUrl(): string {
    return this.ask?.redirectUrl ?? this.savedRedirect ?? UNUSED_REDIRECT;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: "NeoBot",
      redirect_uris: [this.redirectUrl],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
  }

  state(): string {
    return this.ask?.state ?? randomBytes(16).toString("hex");
  }

  async clientInformation(): Promise<OAuthClientInformationMixed | undefined> {
    const { client } = await this.store.load();
    if (!client && !this.ask) throw new SignInRequired();
    return client;
  }

  async saveClientInformation(client: OAuthClientInformationMixed): Promise<void> {
    await this.update({ client, redirectUrl: this.redirectUrl });
  }

  async tokens(): Promise<OAuthTokens | undefined> {
    return (await this.store.load()).tokens;
  }

  async saveTokens(tokens: OAuthTokens): Promise<void> {
    await this.update({ tokens });
  }

  async redirectToAuthorization(url: URL): Promise<void> {
    if (!this.ask) throw new SignInRequired();
    await this.ask.open(url);
  }

  async saveCodeVerifier(verifier: string): Promise<void> {
    await this.update({ verifier });
  }

  async codeVerifier(): Promise<string> {
    const { verifier } = await this.store.load();
    if (!verifier) throw new Error("The sign-in was not started from this app.");
    return verifier;
  }

  async invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier" | "discovery"): Promise<void> {
    const state = await this.store.load();
    if (scope === "all") return this.store.save({ redirectUrl: state.redirectUrl });
    const { [scope]: _dropped, ...rest } = state;
    await this.store.save(rest);
  }

  async saveDiscoveryState(discovery: OAuthDiscoveryState): Promise<void> {
    await this.update({ discovery });
  }

  async discoveryState(): Promise<OAuthDiscoveryState | undefined> {
    return (await this.store.load()).discovery;
  }

  private async update(patch: Partial<OAuthState>): Promise<void> {
    await this.store.save({ ...(await this.store.load()), ...patch });
  }
}

const SIGN_IN_TIMEOUT_MS = 5 * 60_000;

const DONE_PAGE = `<!doctype html><meta charset="utf-8"><title>NeoBot</title>
<body style="font-family:-apple-system,system-ui,sans-serif;display:grid;place-items:center;height:90vh;color:#141a22">
<div style="text-align:center"><h2>NeoBot 已获得授权</h2><p>可以关闭这个页面，回到 NeoBot。<br>NeoBot is signed in. You can close this page.</p></div>`;

export interface Callback {
  redirectUrl: string;
  state: string;
  /** The authorization code, once the browser comes back with it. */
  code: Promise<string>;
  close(): void;
}

/**
 * Listens on a loopback port for the authorization server's redirect (RFC 8252). The port
 * of an earlier sign-in is preferred, since the client was registered with that address.
 */
export async function listenForCallback(preferredPort: number | null, signal?: AbortSignal): Promise<Callback> {
  const state = randomBytes(16).toString("hex");
  let settle: { resolve(code: string): void; reject(err: Error): void } = { resolve: () => {}, reject: () => {} };
  const code = new Promise<string>((resolve, reject) => {
    settle = { resolve, reject };
  });
  code.catch(() => {});
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== "/callback") {
      res.writeHead(404).end();
      return;
    }
    const error = url.searchParams.get("error");
    const given = url.searchParams.get("code");
    if (url.searchParams.get("state") !== state || (!error && !given)) {
      res.writeHead(400, { "content-type": "text/plain; charset=utf-8" }).end("This sign-in link is not the one NeoBot started.");
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(DONE_PAGE);
    if (error) settle.reject(new Error(url.searchParams.get("error_description") ?? error));
    else settle.resolve(given as string);
  });
  const listen = (port: number) =>
    new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", () => {
        server.off("error", reject);
        resolve();
      });
    });
  try {
    await listen(preferredPort ?? 0);
  } catch {
    await listen(0);
  }
  const timer = setTimeout(() => settle.reject(new Error("The sign-in was not finished within 5 minutes.")), SIGN_IN_TIMEOUT_MS);
  const abort = () => settle.reject(new Error("The sign-in was stopped."));
  signal?.addEventListener("abort", abort, { once: true });
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
    server.close();
    server.closeAllConnections();
  };
  void code.then(close, close);
  return { redirectUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/callback`, state, code, close };
}
