// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { PREVIEW_IMAGE, previewHead } from "./link-preview";

const PAGE = {
  origin: "https://launch.example.org",
  path: "/",
  title: "SMART on openEHR launcher",
  description: "A sandbox.",
};

function contentOf(meta: ReturnType<typeof previewHead>["meta"], key: string): string | undefined {
  return meta.find((entry) => ("name" in entry ? entry.name : entry.property) === key)?.content;
}

describe("previewHead (Open Graph protocol, X cards)", () => {
  it("builds the canonical URL and og:url from the configured origin", () => {
    const head = previewHead(PAGE);
    expect(head.links).toEqual([{ rel: "canonical", href: "https://launch.example.org/" }]);
    expect(contentOf(head.meta, "og:url")).toBe("https://launch.example.org/");
  });

  it("names the same-origin preview image by its absolute URL, size and alt text", () => {
    const head = previewHead({ ...PAGE, origin: "http://localhost:3000" });
    expect(contentOf(head.meta, "og:image")).toBe("http://localhost:3000/og-image.png");
    expect(contentOf(head.meta, "twitter:image")).toBe("http://localhost:3000/og-image.png");
    expect(contentOf(head.meta, "og:image:width")).toBe("1200");
    expect(contentOf(head.meta, "og:image:height")).toBe("630");
    expect(contentOf(head.meta, "og:image:alt")).toBe(PREVIEW_IMAGE.alt);
    expect(contentOf(head.meta, "twitter:image:alt")).toBe(PREVIEW_IMAGE.alt);
  });

  it("carries the page's title and description in every vocabulary", () => {
    const head = previewHead(PAGE);
    for (const key of ["og:title", "twitter:title"]) {
      expect(contentOf(head.meta, key)).toBe(PAGE.title);
    }
    for (const key of ["description", "og:description", "twitter:description"]) {
      expect(contentOf(head.meta, key)).toBe(PAGE.description);
    }
    expect(contentOf(head.meta, "og:type")).toBe("website");
    expect(contentOf(head.meta, "og:site_name")).toBe("SMART on openEHR launcher");
    expect(contentOf(head.meta, "twitter:card")).toBe("summary_large_image");
  });
});
