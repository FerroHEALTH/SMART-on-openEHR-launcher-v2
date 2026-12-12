#!/usr/bin/env bash
# SPDX-FileCopyrightText: Cadasto B.V.
# SPDX-License-Identifier: Apache-2.0
#
# The Inferno lane's EHR: it asks the launcher's own launch page for an EHR
# launch of the kit's app at LAUNCH_URI (one GET, which the server renders with
# the app launch URL holding `iss` and `launch`), checks that its `iss` is ISS,
# the issuer the kit waits on, and opens the URL as an EHR does (SMART App
# Launch 2.2, "Launch App: EHR Launch"; SMART on openEHR, "Embedded iFrame
# Launch"). The launch skips the simulated sign-in and consent, names one EHR
# and one practitioner and no episode, and uses an open client. It runs inside
# the kit's container, where CURL_CA_BUNDLE trusts the lane's CA. No
# specification governs the script: our own design, after the spike on #233.
#
#   scripts/inferno/ehr-launch.sh LAUNCH_URI ISS
set -euo pipefail

[[ "$#" -eq 2 ]] || {
  echo "usage: scripts/inferno/ehr-launch.sh LAUNCH_URI ISS" >&2
  exit 2
}
launch_uri=$1 iss=$2
ehr=c89b7177-a5be-41bd-9d4f-92815ff2b310

# The launch form reads its values as JSON from the search params.
page=$(curl -fsS -G "$iss/" \
  --data-urlencode "ehrIds=\"$ehr\"" --data-urlencode 'practitionerIds="practitioner-01"' \
  --data-urlencode skipLogin=true --data-urlencode skipConsent=true \
  --data-urlencode 'episodeMode="none"' --data-urlencode "launchUrl=\"$launch_uri\"")
app_url=$(grep -oE "${launch_uri//./\\.}\\?iss=[^\"\\\\<&]+&(amp;)?launch=[A-Za-z0-9_-]+" <<< "$page" |
  head -1 | sed 's/&amp;/\&/' || true)
[[ -n "$app_url" ]] || {
  echo "ehr-launch: the launcher rendered no app launch URL" >&2
  exit 1
}
got_iss=$(sed -nE 's/.*[?&]iss=([^&]+).*/\1/p' <<< "$app_url" |
  ruby -ruri -e 'print URI.decode_www_form_component(STDIN.read)')
[[ "$got_iss" == "$iss" ]] || {
  echo "ehr-launch: the launch names iss $got_iss, and the kit waits on $iss" >&2
  exit 1
}
curl -fsS -o /dev/null -w 'ehr-launch: the kit answered the launch with %{http_code}\n' "$app_url"
