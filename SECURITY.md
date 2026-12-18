# Security Policy

## Reporting a vulnerability

Please **do not** open a public issue for security problems. Instead, use
GitHub's private vulnerability reporting for this repository
(**Security → Report a vulnerability**) or contact the maintainer via
[GitHub](https://github.com/padam421) /
[LinkedIn](https://www.linkedin.com/in/padam-kishore-031b8b377/).

Include: affected portal/endpoint, steps to reproduce with **synthetic**
data only, and the impact you observed. Never include real case details,
client documents, passwords, OTPs, or API keys.

## Scope notes

- AI output is legal information, not legal advice; incorrect AI output is a
  quality issue (open a normal issue with a synthetic example), unless it
  exposes another user's data.
- Session, OTP, Google sign-in, document-upload, and admin-verification
  flows are in scope.
- The hosted demo runs with synthetic/demo configuration; please do not
  attempt denial-of-service or credential attacks against it.

## Handling secrets

Real credentials belong only in a local `.env` (git-ignored) or the hosting
provider's secret settings — never in commits, issues, or pull requests.
If a secret is ever committed, rotate it immediately; removing it from the
latest commit is not sufficient.
