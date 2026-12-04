import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { UpdateController, type Updater } from "../src/main/updates";
import type { UpdateState } from "../src/shared/ipc";

/** Stands in for electron-updater: a test says what each request leads to. */
class FakeUpdater extends EventEmitter {
  autoDownload = true;
  installed = 0;
  onCheck: () => void = () => this.emit("update-not-available");
  onDownload: () => void = () => {};

  async checkForUpdates(): Promise<void> {
    this.emit("checking-for-update");
    this.onCheck();
  }

  async downloadUpdate(): Promise<void> {
    this.onDownload();
  }

  quitAndInstall(): void {
    this.installed++;
  }
}

function setup() {
  const updater = new FakeUpdater();
  const seen: UpdateState[] = [];
  const controller = new UpdateController(updater as unknown as Updater, (state) => seen.push(state));
  return { updater, controller, seen };
}

describe("updating the app", () => {
  it("answers unsupported for a copy that cannot update itself, whatever is asked", async () => {
    const controller = new UpdateController(null, () => {
      throw new Error("nothing changes");
    });
    expect(controller.state).toEqual({ status: "unsupported" });
    expect(await controller.check()).toEqual({ status: "unsupported" });
    expect(await controller.download()).toEqual({ status: "unsupported" });
    expect(controller.install()).toBe(false);
    controller.schedule();
  });

  it("downloads nothing by itself, and says when there is nothing newer", async () => {
    const { updater, controller, seen } = setup();
    expect(updater.autoDownload).toBe(false);
    expect(controller.state).toEqual({ status: "idle", checkedAt: null });
    expect(await controller.check()).toMatchObject({ status: "idle", checkedAt: expect.stringMatching(/^\d{4}-/) });
    expect(seen.map((s) => s.status)).toEqual(["checking", "checking", "idle"]);
    expect(controller.install()).toBe(false);
  });

  it("goes from available to downloading to ready only as the user asks, then installs", async () => {
    const { updater, controller } = setup();
    updater.onCheck = () => updater.emit("update-available", { version: "1.4.0" });
    expect(await controller.download()).toEqual({ status: "idle", checkedAt: null });
    expect(await controller.check()).toEqual({ status: "available", version: "1.4.0" });

    updater.onDownload = () => {
      updater.emit("download-progress", { percent: 41.6 });
      expect(controller.state).toEqual({ status: "downloading", version: "1.4.0", percent: 42 });
      updater.emit("update-downloaded", { version: "1.4.0" });
    };
    expect(await controller.download()).toEqual({ status: "ready", version: "1.4.0" });
    // A check while an update waits to be installed must not lose it.
    expect(await controller.check()).toEqual({ status: "ready", version: "1.4.0" });
    expect(controller.install()).toBe(true);
    expect(updater.installed).toBe(1);
  });

  it("reports a failed check or download, and can be tried again", async () => {
    const { updater, controller } = setup();
    updater.checkForUpdates = async () => {
      throw new Error("net::ERR_INTERNET_DISCONNECTED");
    };
    expect(await controller.check()).toEqual({ status: "error", message: "net::ERR_INTERNET_DISCONNECTED" });

    updater.checkForUpdates = async () => {
      updater.emit("update-available", { version: "1.4.0" });
    };
    expect(await controller.check()).toEqual({ status: "available", version: "1.4.0" });
    updater.onDownload = () => updater.emit("error", new Error("sha512 checksum mismatch"));
    expect(await controller.download()).toEqual({ status: "error", message: "sha512 checksum mismatch" });
    expect(controller.install()).toBe(false);
  });

  it("does not stay on checking when the updater answers without saying anything", async () => {
    const { updater, controller } = setup();
    updater.checkForUpdates = async () => {};
    expect((await controller.check()).status).toBe("idle");
  });
});
