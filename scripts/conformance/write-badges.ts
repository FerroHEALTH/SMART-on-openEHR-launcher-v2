#!/usr/bin/env node
// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

// Writes conformance/badges/ from the lanes' expected-results files; tests/unit/conformance-badges.test.ts
// fails when the two differ. Run it from the repository root after changing an expected file.

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { renderBadges } from "./badges.ts";

for (const [file, content] of Object.entries(renderBadges("."))) {
  writeFileSync(join("conformance/badges", file), content);
}
