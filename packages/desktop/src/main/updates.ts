import type { UpdateState } from "../shared/ipc";

/** The part of electron-updater's `autoUpdater` this uses, so a test can stand in for it. */
export interface Updater {
  autoDownload: boolean;
  checkForUpdates(): Promise<unknown>;
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(): void;
  on(event: "checking-for-update" | "update-not-available", listener: () => void): unknown;
  on(event: "update-available" | "update-downloaded", listener: (info: { version: string }) => void): unknown;
  on(event: "download-progress", listener: (progress: { percent: number }) => void): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
}

const FIRST_CHECK_MS = 15_000;
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

/**
 * Follows the updater and tells the window where an update stands. Nothing is downloaded
 * until the user asks, and nothing is installed until they ask again. Without an updater, as
 * when run from source or built with no update address, every request answers `unsupported`.
 */
export class UpdateController {
  private current: UpdateState;
  private timers: ReturnType<typeof setTimeout>[] = [];

  constructor(
    private readonly updater: Updater | null,
    private readonly onChange: (state: UpdateState) => void,
  ) {
    this.current = updater ? { status: "idle", checkedAt: null } : { status: "unsupported" };
    if (!updater) return;
    updater.autoDownload = false;
    updater.on("checking-for-update", () => this.set({ status: "checking" }));
    updater.on("update-available", (info) => this.set({ status: "available", version: info.version }));
    updater.on("update-not-available", () => this.set({ status: "idle", checkedAt: new Date().toISOString() }));
    updater.on("download-progress", (progress) => {
      if (this.current.status === "available" || this.current.status === "downloading") {
        this.set({ status: "downloading", version: this.current.version, percent: Math.round(progress.percent) });
      }
    });
    updater.on("update-downloaded", (info) => this.set({ status: "ready", version: info.version }));
    updater.on("error", (error) => this.set({ status: "error", message: error.message }));
  }

  get state(): UpdateState {
    return this.current;
  }

  /** Checks soon after launch and then a few times a day, while the app stays open. */
  schedule(): void {
    if (!this.updater) return;
    this.timers.push(setTimeout(() => void this.check(), FIRST_CHECK_MS));
    this.timers.push(setInterval(() => void this.check(), CHECK_EVERY_MS));
  }

  stop(): void {
    for (const timer of this.timers.splice(0)) clearTimeout(timer);
  }

  /** Asks whether there is a newer version. Leaves a download under way, or a finished one, alone. */
  async check(): Promise<UpdateState> {
    const busy = this.current.status === "checking" || this.current.status === "downloading" || this.current.status === "ready";
    if (!this.updater || busy) return this.current;
    this.set({ status: "checking" });
    await this.updater.checkForUpdates().catch((error: Error) => this.fail(error));
    // An updater that answers without an event, as when it is switched off, would leave "checking" forever.
    if (this.current.status === "checking") this.set({ status: "idle", checkedAt: new Date().toISOString() });
    return this.current;
  }

  async download(): Promise<UpdateState> {
    if (!this.updater || this.current.status !== "available") return this.current;
    this.set({ status: "downloading", version: this.current.version, percent: 0 });
    await this.updater.downloadUpdate().catch((error: Error) => this.fail(error));
    return this.current;
  }

  /** Quits and starts the new version; false when no update is ready. */
  install(): boolean {
    if (!this.updater || this.current.status !== "ready") return false;
    this.updater.quitAndInstall();
    return true;
  }

  private fail(error: Error): void {
    if (this.current.status !== "error") this.set({ status: "error", message: error.message });
  }

  private set(state: UpdateState): void {
    this.current = state;
    this.onChange(state);
  }
}
