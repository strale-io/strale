// strale.dev redesign (DEC-20260902-A). Static output: every page is generated
// at build time from the live API (src/lib/site-data.ts). No adapter, no server.
import { defineConfig } from "astro/config";
import { fileURLToPath } from "node:url";
import { writeTextVersions } from "./src/lib/text-version.mjs";
import { CHECK_A_LIST_LIVE } from "./src/lib/code-facts.ts";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));

export default defineConfig({
  site: process.env.STRALE_SITE_URL ?? "https://strale.io",
  output: "static",
  trailingSlash: "never",
  build: { format: "file" },
  devToolbar: { enabled: false },
  integrations: [
    {
      name: "strale-redirects",
      hooks: { "astro:config:setup": ({ injectRoute }) => injectRoute({ pattern: "/_redirects", entrypoint: fileURLToPath(new URL("./src/endpoints/redirects.ts", import.meta.url)), prerender: true }) },
    },
    {
      // Outside src/pages, so the page exists only while its one switch is on (code-facts.ts).
      name: "strale-check-a-list",
      hooks: {
        "astro:config:setup": ({ injectRoute }) => {
          if (CHECK_A_LIST_LIVE) injectRoute({ pattern: "/check-a-list", entrypoint: fileURLToPath(new URL("./src/switched-off/check-a-list.astro", import.meta.url)), prerender: true });
        },
      },
    },
    {
      name: "strale-text-versions",
      hooks: {
        "astro:build:done": ({ dir, logger }) => {
          const started = performance.now();
          const written = writeTextVersions(fileURLToPath(dir));
          logger.info(`${written} pages as Markdown in ${((performance.now() - started) / 1000).toFixed(1)} s`);
        },
      },
    },
  ],
  vite: {
    resolve: { alias: { "@design": fileURLToPath(new URL("../../design", import.meta.url)) } },
    server: { fs: { allow: [repoRoot] } },
  },
});
