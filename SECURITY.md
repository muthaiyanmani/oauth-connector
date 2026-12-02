# Security Policy

## Supported versions

| Version | Supported |
|---|---|
| 0.1.x | ✅ |
| < 0.1 | ❌ (please upgrade; 0.0.x treated Zoho error responses as valid tokens) |

## Reporting a vulnerability

Please **do not** open a public issue for security problems.

Report privately via GitHub's [private vulnerability reporting](https://github.com/muthaiyanmani/oauth-connector/security/advisories/new)
or by email to **support@vitrora.io** with:

- a description of the issue and its impact,
- steps to reproduce or a proof of concept,
- affected versions.

We will acknowledge your report as soon as possible, keep you updated on the fix, and credit you in the
release notes unless you prefer otherwise.

## Scope and hardening notes

oauth-connector handles OAuth client secrets and tokens. By design it:

- never writes client secrets, tokens, authorization codes or raw token-endpoint responses to logs
  or error messages (see `redact()`),
- only sends Zoho credentials to known Zoho accounts servers (unless `allowCustomAccountsDomain` is set),
- encrypts stored tokens with AES-256-GCM when `encryptionKey` is provided,
- has zero runtime dependencies.

Keep `clientSecret`, refresh tokens and `encryptionKey` in environment variables or a secret manager,
and never commit token files.
