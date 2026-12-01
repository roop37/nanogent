# 0008: GitHub App with user authorization, tokens kept in the web app

Users import repositories and publish work through one GitHub App. The web app uses the app's **user authorization**
(OAuth with PKCE), so what Nanogent can touch is the intersection of what the app is installed on and what the user can
reach, and writes are made as that user.

User and refresh tokens are stored encrypted (AES-256-GCM, owner id as additional authenticated data) in Postgres, one row
per owner. The key is an environment secret in Vercel. GitHub rotates the refresh token on use, so refreshes are serialised
with a row lock. Every use of a project re-checks that the repository is still reachable with the user's own token.

The runner never receives a GitHub credential. It gets a public repository URL and a commit. As a result private
repositories can be imported and browsed, but not run, until sandbox isolation and setup-time network limits have been
verified for private code.

Consequences:
- Losing or rotating `NANOGENT_GITHUB_TOKEN_KEY` means every user reconnects GitHub.
- Disconnecting deletes our copy of the tokens but does not revoke the grant at GitHub.
- Both are listed under known gaps in [security](../security.md#known-gaps).

See [workspace.md](../workspace.md) for the user flow and [operations.md](../operations.md#github-app) for registration.
