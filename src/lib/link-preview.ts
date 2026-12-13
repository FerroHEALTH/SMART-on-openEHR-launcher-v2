// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { APP_NAME } from "./page-title";

// NOTE: no specification governs this: our own design (#224), following the Open Graph protocol
// (https://ogp.me) and the X card markup; a crawler reads absolute URLs only.

/** The preview image a shared link shows, a static file in `public/` that scripts/brand renders. */
export const PREVIEW_IMAGE = {
  path: "/og-image.png",
  type: "image/png",
  width: 1200,
  height: 630,
  alt: "SMART on openEHR launcher: a developer sandbox with a simulated authorization server and the openEHR API, through the launcher's proxy.",
} as const;

/**
 * The browser chrome colour: the FerroHEALTH slate-blue accent (`--primary` in
 * `src/styles/app.css`), one value because the head keeps one `theme-color` per name.
 */
export const THEME_COLOUR = "#3f6070";

/** A page people should find through a search or a shared link. */
export interface PreviewPage {
  /** The launcher's external origin, from `LAUNCHER_ORIGIN`. */
  readonly origin: string;
  /** The page's path, which becomes its canonical URL. */
  readonly path: string;
  /** The document title. */
  readonly title: string;
  readonly description: string;
}

/** A `meta` entry of a route's `head()`. */
type MetaEntry =
  | { readonly name: string; readonly content: string }
  | {
      readonly property: string;
      readonly content: string;
    };

/**
 * Returns the head tags of a page people should find: its description, canonical URL, the Open
 * Graph tags and a large-image X card, all with absolute URLs built from the origin.
 */
export function previewHead(page: PreviewPage): {
  meta: MetaEntry[];
  links: { rel: string; href: string }[];
} {
  const url = new URL(page.path, page.origin).href;
  const image = new URL(PREVIEW_IMAGE.path, page.origin).href;
  return {
    meta: [
      { name: "description", content: page.description },
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: APP_NAME },
      { property: "og:title", content: page.title },
      { property: "og:description", content: page.description },
      { property: "og:url", content: url },
      { property: "og:image", content: image },
      { property: "og:image:type", content: PREVIEW_IMAGE.type },
      { property: "og:image:width", content: String(PREVIEW_IMAGE.width) },
      { property: "og:image:height", content: String(PREVIEW_IMAGE.height) },
      { property: "og:image:alt", content: PREVIEW_IMAGE.alt },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: page.title },
      { name: "twitter:description", content: page.description },
      { name: "twitter:image", content: image },
      { name: "twitter:image:alt", content: PREVIEW_IMAGE.alt },
    ],
    links: [{ rel: "canonical", href: url }],
  };
}

/** The `meta` entry that keeps a page out of a search index. */
export const NOINDEX_META = { name: "robots", content: "noindex" } as const;
