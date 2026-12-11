// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

// NOTE: no specification governs this: our own design (#185); the content grows to 100rem
// (1600 px) and the side padding grows with the viewport, so the header, page and footer line up.
/** The width and side padding every launcher page and its footer share. */
export const PAGE_WIDTH =
  "mx-auto w-full max-w-[calc(100rem_+_2*clamp(1rem,3.5vw,3rem))] px-[clamp(1rem,3.5vw,3rem)]";
