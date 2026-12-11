#!/usr/bin/env node
// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

// Writes the tracked .env.example from scripts/dev/env-template.ts; tests/unit/env-template.test.ts
// fails when the two differ. Run it from the repository root after changing the template.

import { writeFileSync } from "node:fs";
import { renderExample } from "./env-template.ts";

writeFileSync(".env.example", renderExample());
