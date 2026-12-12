#!/usr/bin/env bash
# SPDX-FileCopyrightText: Cadasto B.V.
# SPDX-License-Identifier: Apache-2.0
#
# The Inferno lane's browser: it follows the kit's authorization request to the
# kit's redirect URI. Every launch of the lane skips the simulated sign-in and
# consent, so the launcher's authorize endpoint answers with the redirect at
# once (RFC 6749 §4.1.2). It runs inside the kit's container, where
# CURL_CA_BUNDLE trusts the lane's CA. No specification governs the script:
# our own design.
#
#   scripts/inferno/authorize.sh AUTHORIZATION_URL
set -euo pipefail

[[ "$#" -eq 1 ]] || {
  echo "usage: scripts/inferno/authorize.sh AUTHORIZATION_URL" >&2
  exit 2
}
curl -fsS -L --max-redirs 5 -o /dev/null \
  -w 'authorize: %{num_redirects} redirects, ended at the kit with %{http_code}\n' "$1"
