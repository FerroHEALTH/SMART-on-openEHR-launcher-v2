// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { folderPathSchema, folderPathSegments, joinFolderPath } from "./folder-path";
import { formatPersonName } from "./types";

describe("folderPathSchema (ITS-REST `path` query parameter)", () => {
  it.each(["episodes", "episodes/a/b/c", "my folder/x"])("accepts %s", (path) => {
    expect(folderPathSchema.safeParse(path).success).toBe(true);
  });

  it.each(["", "/episodes", "episodes/", "a//b", "é", "a".repeat(257)])("refuses %j", (path) => {
    expect(folderPathSchema.safeParse(path).success).toBe(false);
  });

  it("splits and joins a path", () => {
    expect(folderPathSegments("episodes/a")).toEqual(["episodes", "a"]);
    expect(joinFolderPath("episodes", "a")).toBe("episodes/a");
  });
});

describe("formatPersonName", () => {
  it("writes the given names, then the family name", () => {
    expect(formatPersonName({ given: ["Anna", "Maria"], family: "Example" })).toBe(
      "Anna Maria Example",
    );
  });
});
