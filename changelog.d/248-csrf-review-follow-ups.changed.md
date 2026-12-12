- A picker read of the configured CDR now counts against 600 reads a minute per client address,
  and a picker read past that limit, or past the remote CDR limit, answers 429 with `Retry-After`
  and the problem `rate-limited` without reading the CDR. A refused server function call writes
  one `serverfn.csrf-refused` log line that names the deciding header, never an `Origin`,
  `Referer` or cookie value (OWASP ASVS 5.0 16.3.3).
