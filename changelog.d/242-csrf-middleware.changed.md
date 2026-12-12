- Every server function now refuses a call from another site with a plain-text 403 that names
  the header that decided it: the call needs `Sec-Fetch-Site: same-origin` or, from a browser
  that sends no Fetch Metadata, an `Origin` or `Referer` of the launcher (OWASP ASVS 5.0 3.5.1
  and 3.5.3). The launch form, the pickers and the remote CDR check work as before.
