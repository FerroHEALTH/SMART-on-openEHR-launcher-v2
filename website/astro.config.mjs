// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

// The launcher's documentation site, a GitHub Pages project site served under the repository
// name: https://ferrohealth.github.io/SMART-on-openEHR-launcher-v2/.
import { unified } from "@astrojs/markdown-remark";
import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";
import { rehypeFocusableTables } from "./src/plugins/rehype-focusable-tables.ts";

const repository = "https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2";
const site = "https://ferrohealth.github.io";
const base = "/SMART-on-openEHR-launcher-v2";
// The preview image of every page, rendered by scripts/brand/link-previews.ts; a crawler reads
// absolute URLs only (https://ogp.me).
const previewImage = `${site}${base}/og-image.png`;
const previewAlt =
  "SMART on openEHR launcher documentation: guides and reference for launches, scopes, the proxy and running your own launcher.";

export default defineConfig({
  site,
  base,
  trailingSlash: "always",
  markdown: { processor: unified({ rehypePlugins: [rehypeFocusableTables] }) },
  integrations: [
    starlight({
      title: "SMART on openEHR launcher",
      description:
        "A developer sandbox for SMART on openEHR apps: a simulated authorization server, and synthetic demo data in a real openEHR CDR through the launcher's proxy.",
      favicon: "/favicon.svg",
      customCss: ["@fontsource-variable/geist", "./src/styles/theme.css"],
      head: [
        // A `head` entry is written as given, so the site's base is added here by hand.
        { tag: "script", attrs: { src: `${base}/search-label.js`, defer: true } },
        // The launcher's accent, its THEME_COLOUR (src/lib/link-preview.ts).
        { tag: "meta", attrs: { name: "theme-color", content: "#3f6070" } },
        { tag: "link", attrs: { rel: "apple-touch-icon", href: `${base}/apple-touch-icon.png` } },
        { tag: "link", attrs: { rel: "manifest", href: `${base}/manifest.webmanifest` } },
        { tag: "meta", attrs: { property: "og:image", content: previewImage } },
        { tag: "meta", attrs: { property: "og:image:type", content: "image/png" } },
        { tag: "meta", attrs: { property: "og:image:width", content: "1200" } },
        { tag: "meta", attrs: { property: "og:image:height", content: "630" } },
        { tag: "meta", attrs: { property: "og:image:alt", content: previewAlt } },
        { tag: "meta", attrs: { name: "twitter:image", content: previewImage } },
        { tag: "meta", attrs: { name: "twitter:image:alt", content: previewAlt } },
      ],
      social: [{ icon: "github", label: "GitHub", href: repository }],
      editLink: { baseUrl: `${repository}/edit/main/website/` },
      lastUpdated: false,
      sidebar: [
        {
          label: "Start here",
          items: [{ label: "Overview", link: "/" }, "getting-started"],
        },
        {
          label: "Guides",
          items: [
            "guides/launch-your-app",
            "guides/scopes-and-proxy",
            "guides/simulated-errors",
            "guides/ehds-person-access",
            "guides/sandbox-limits",
          ],
        },
        {
          label: "Concepts",
          items: [
            "concepts/smart-on-openehr",
            "concepts/launch-types",
            "concepts/clients",
            "concepts/launch-context",
            "concepts/issuer-and-launch",
          ],
        },
        {
          label: "Reference",
          items: [
            "reference/endpoints",
            "reference/scopes",
            "reference/proxy",
            "reference/errors",
            "reference/demo-data",
            "reference/configuration",
          ],
        },
        {
          label: "Run your own",
          items: ["run/self-hosting", "run/from-source"],
        },
        {
          label: "Project",
          items: ["project/specifications", "project/conformance"],
        },
      ],
    }),
  ],
});
