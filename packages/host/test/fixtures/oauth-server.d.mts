export function startOAuthServer(): Promise<{ url: string; close(): void }>;
