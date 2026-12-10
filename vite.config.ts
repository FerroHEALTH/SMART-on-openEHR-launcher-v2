// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";

export default defineConfig({
  server: {
    port: 3000,
    // Agent worktrees under .claude/worktrees/ are whole checkouts; watching them would reload
    // the dev server whenever one of them changes.
    watch: { ignored: ["**/.claude/worktrees/**"] },
  },
  resolve: { tsconfigPaths: true },
  // Start before React (https://tanstack.com/start/latest/docs/framework/react/build-from-scratch),
  // Nitro between them for the Node server in .output/
  // (https://tanstack.com/start/latest/docs/framework/react/guide/hosting).
  // The startup plugins load the keys and LAUNCHER_ORIGIN before the first request, so a bad
  // configuration stops the server at once (https://nitro.build/docs/plugins).
  plugins: [
    tailwindcss(),
    tanstackStart(),
    nitro({
      plugins: ["./src/server/startup/check-keys.ts", "./src/server/startup/check-origin.ts"],
    }),
    viteReact(),
  ],
});
