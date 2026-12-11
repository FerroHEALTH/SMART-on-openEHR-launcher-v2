// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

// The launcher's documentation site, a GitHub Pages project site served under the repository
// name: https://ferrohealth.github.io/SMART-on-openEHR-launcher-v2/.
import { unified } from "@astrojs/markdown-remark";
import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";
import { rehypeFocusableTables } from "./src/plugins/rehype-focusable-tables.ts";

const repository = "https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2";
const base = "/SMART-on-openEHR-launcher-v2";

export default defineConfig({
  site: "https://ferrohealth.github.io",
  base,
  trailingSlash: "always",
  markdown: { processor: unified({ rehypePlugins: [rehypeFocusableTables] }) },
  integrations: [
    starlight({
      title: "SMART on openEHR launcher",
      description:
        "A developer sandbox for SMART on openEHR apps: a mock authorization server and an openEHR proxy with synthetic demo data.",
      favicon: "/favicon.svg",
      customCss: ["@fontsource-variable/geist", "./src/styles/theme.css"],
      head: [
        // A `head` entry is written as given, so the site's base is added here by hand.
        { tag: "script", attrs: { src: `${base}/search-label.js`, defer: true } },
        { tag: "meta", attrs: { name: "theme-color", content: "#171717" } },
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
            "reference/scopes",
            "reference/endpoints",
            "reference/errors",
            "reference/proxy",
            "reference/demo-data",
          ],
        },
        {
          label: "Run your own",
          items: ["run/self-hosting"],
        },
        {
          label: "Project",
          items: ["project/specifications", "project/mcp"],
        },
      ],
    }),
  ],
});
