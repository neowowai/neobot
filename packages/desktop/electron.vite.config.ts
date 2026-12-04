import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";
import type { Plugin } from "vite";

/** The dev server injects an inline script for hot reload, which the production CSP forbids. */
const relaxCspInDev: Plugin = {
  name: "neobot-relax-csp-in-dev",
  apply: "serve",
  transformIndexHtml: (html) => html.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'"),
};

// Only `dependencies` stay external (the ripgrep binary has to be found on disk);
// the workspace packages and everything in `devDependencies` are bundled.
export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    plugins: [react(), relaxCspInDev],
  },
});
