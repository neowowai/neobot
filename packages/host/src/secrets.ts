import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

/** Where API keys live. Implementations must never write a key in plain text. */
export interface SecretStore {
  get(name: string): Promise<string | null>;
  set(name: string, value: string): Promise<void>;
  delete(name: string): Promise<void>;
}

/** Encrypts with a key the OS keeps, such as Electron's safeStorage (macOS Keychain, Windows DPAPI). */
export interface SecretCipher {
  encrypt(plain: string): Buffer;
  decrypt(data: Buffer): string;
}

/**
 * Secrets encrypted with `cipher` in one JSON file (`name` → base64 ciphertext), readable
 * only by the owner. Without the OS-held key the file is useless, so it can sit in `~/.neobot`.
 */
export class EncryptedFileSecretStore implements SecretStore {
  constructor(
    readonly file: string,
    private readonly cipher: SecretCipher,
  ) {}

  /** A secret the OS key can no longer decrypt (keychain reset, app renamed) reads as missing, so the user re-enters it. */
  async get(name: string): Promise<string | null> {
    const entry = (await this.load())[name];
    if (entry === undefined) return null;
    try {
      return this.cipher.decrypt(Buffer.from(entry, "base64"));
    } catch {
      return null;
    }
  }

  async set(name: string, value: string): Promise<void> {
    const entries = await this.load();
    entries[name] = this.cipher.encrypt(value).toString("base64");
    await this.save(entries);
  }

  async delete(name: string): Promise<void> {
    const entries = await this.load();
    if (!(name in entries)) return;
    delete entries[name];
    await this.save(entries);
  }

  private async load(): Promise<Record<string, string>> {
    const text = await readFile(this.file, "utf8").catch((err: NodeJS.ErrnoException) => {
      if (err.code === "ENOENT") return "{}";
      throw err;
    });
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${this.file} is not a JSON object.`);
    return Object.fromEntries(Object.entries(value).filter((e): e is [string, string] => typeof e[1] === "string"));
  }

  private async save(entries: Record<string, string>): Promise<void> {
    await mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const temp = `${this.file}.${process.pid}.tmp`;
    await writeFile(temp, `${JSON.stringify(entries, null, 2)}\n`, { mode: 0o600 });
    await chmod(temp, 0o600);
    await rename(temp, this.file);
  }
}

/** For tests and for hosts that take keys from the environment instead of storing them. */
export class MemorySecretStore implements SecretStore {
  private readonly values = new Map<string, string>();

  async get(name: string): Promise<string | null> {
    return this.values.get(name) ?? null;
  }

  async set(name: string, value: string): Promise<void> {
    this.values.set(name, value);
  }

  async delete(name: string): Promise<void> {
    this.values.delete(name);
  }
}

/** Enough of a key to recognise it: `sk-ant-…a1B2`. */
export function keyHint(key: string): string {
  const prefix = key.startsWith("sk-ant-") ? "sk-ant-" : key.slice(0, 3);
  return key.length <= 12 ? "…" : `${prefix}…${key.slice(-4)}`;
}
