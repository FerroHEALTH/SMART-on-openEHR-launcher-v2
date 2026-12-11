- The launcher bundles a sample SMART on openEHR app under `/sample-app`. It reads
  discovery from `iss`, runs the authorization code flow with PKCE `S256`, a random
  `state` and a `nonce` (SMART App Launch 2.2, "App Launch"), shows the token
  response, the launch context and the decoded access token and `id_token`, and runs
  an EHR read, a stored query and an ad-hoc AQL query through the proxy, each answer
  or refusal shown with its RFC 6750 challenge.
- An EHR launch with an empty launch URL now opens the bundled sample app, and the
  launch form starts with the first fixture EHR, so an EHR launch works with no
  input. A standalone launch offers "Open the sample app" beside its issuer.
