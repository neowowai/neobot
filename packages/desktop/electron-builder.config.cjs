/**
 * Packaging, one script per system, each run on that system:
 *
 * - `dist:mac` makes a dmg signed ad hoc, for this computer. With NEOBOT_RELEASE=1
 *   (`dist:mac:release`) the app is signed with the Developer ID certificate in the keychain
 *   (or CSC_LINK), hardened, notarized, and built as a zip too, which is what an installed
 *   copy downloads to update itself.
 * - `dist:linux` makes an AppImage and a tar.gz. node-pty has no compiled part for Linux, so
 *   it is compiled during the build: that needs a C++ compiler, make and Python there.
 * - `dist:win` makes an installer (NSIS). It is not signed, so Windows warns before running it.
 *
 * NEOBOT_UPDATE_URL is where a release's files will be served; with NEOBOT_RELEASE=1 the
 * build then writes the file an installed copy reads to update itself (latest-mac.yml,
 * latest-linux.yml, latest.yml). A .deb is left out: it needs a maintainer's e-mail address.
 */
const release = process.env.NEOBOT_RELEASE === "1";
const updateURL = process.env.NEOBOT_UPDATE_URL;
const forLinux = process.argv.includes("--linux");

/**
 * pnpm keeps ripgrep's binaries, and node-pty's compiled parts, for every system; a build takes
 * those of the system and processor it is for. electron-builder 26 fills in ${arch} (x64, arm64)
 * for each target, but its ${platform} is the system the build runs on, so the system is named
 * here, as Node names it. These are added to the `files` above.
 */
const ownBinaries = (system) => [`!**/node_modules/@vscode/ripgrep-!(${system}-\${arch})/**`, `!**/node_modules/node-pty/prebuilds/!(${system}-\${arch})/**`];

const dmg = { target: "dmg", arch: ["arm64"] };
const zip = { target: "zip", arch: ["arm64"] };

module.exports = {
  appId: "com.neobot.desktop",
  productName: "NeoBot",
  copyright: "Copyright © 2026 NeoBot",
  directories: { output: "dist", buildResources: "build" },
  files: [
    "out/**",
    "package.json",
    "!**/node_modules/node-pty/{src,deps,third_party,scripts}/**",
  ],
  // Only `dependencies` are packaged. ripgrep's binary comes in a per-platform package
  // (@vscode/ripgrep-darwin-arm64 …) and cannot run from inside app.asar; nor can node-pty's
  // pty.node and spawn-helper, which it looks for in app.asar.unpacked.
  asarUnpack: ["**/node_modules/@vscode/ripgrep*/**", "**/node_modules/node-pty/**"],
  // node-pty 1.1.0 ships N-API prebuilds for macOS and Windows that load in Electron as they
  // are; rebuilding would compile it from source for nothing. It ships none for Linux.
  npmRebuild: forLinux,
  artifactName: "${productName}-${version}-${arch}.${ext}",
  mac: {
    files: ownBinaries("darwin"),
    category: "public.app-category.developer-tools",
    icon: "build/icon.icns",
    extendInfo: { NSHumanReadableCopyright: "Copyright © 2026 NeoBot" },
    ...(release
      ? // electron-builder 26 finds the "Developer ID Application" identity itself when none is named,
        // applies its default entitlements for the hardened runtime, and notarizes with the
        // credentials in the environment (see scripts/check-release.mjs).
        { target: [dmg, zip], hardenedRuntime: true, notarize: true }
      : // An ad-hoc signature needs the hardened runtime off.
        { target: [dmg], identity: "-", hardenedRuntime: false }),
  },
  dmg: {
    title: "${productName} ${version}",
    window: { width: 540, height: 380 },
    contents: [
      { x: 140, y: 190 },
      { x: 400, y: 190, type: "link", path: "/Applications" },
    ],
  },
  linux: {
    files: ownBinaries("linux"),
    target: ["AppImage", "tar.gz"],
    category: "Development",
    icon: "build/icon.png",
    synopsis: "An AI agent that works on your computer",
    executableName: "neobot",
  },
  win: {
    files: ownBinaries("win32"),
    target: ["nsis"],
    icon: "build/icon.png",
  },
  nsis: {
    // An installer with a page to choose the folder, for the user alone: no administrator is asked for.
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
  },
  // Writes app-update.yml into the app and the latest*.yml beside what an installed copy downloads; nothing is uploaded from here.
  ...(release && updateURL ? { publish: [{ provider: "generic", url: updateURL }] } : {}),
};
