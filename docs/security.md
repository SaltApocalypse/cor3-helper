# Security

## Token policy

The 2.0 extension must not persist bearer tokens by default.

- Tokens live in the content context's in-memory/session adapter.
- Popup and background request authenticated operations through a typed port.
- Popup and background never read a persisted token.
- Reloading/restarting reacquires the live game session.
- A token must not appear in `chrome.storage`, exported logs, snapshots, or diagnostics.

## Log redaction

The infrastructure logger redacts at write time:

- `Authorization` and similar sensitive keys;
- `Bearer ...` strings;
- JWT-shaped strings;
- cookies and session IDs when represented as sensitive keys.

Callers must still avoid logging raw request/response bodies unnecessarily. Redaction is a safety net, not a license to log secrets.

## Runtime logs and exports

- Runtime logs (for example `auto.log`) and DevTools exports may contain game state and session-adjacent metadata even after redaction.
- Never commit raw logs or diagnostic exports. The repository ignores `*.log`; keep exports outside the working tree or in an ignored path.
- Use the DevTools log viewer and inspect the redacted output before attaching logs to an issue.
- Retention is bounded by the in-memory/session log store; exported files are the user's responsibility.

## Permissions

The 2.0 manifest requests only the permissions it uses: `storage`, `tabs`, `sidePanel`, `contextMenus` and `alarms`. Host access is limited to the game origins and the fork's own GitHub paths for update metadata.

The permission surface is frozen by `.github/permissions-baseline.json` and checked by `scripts/check-permissions.mjs` in CI and before every release. Chrome disables an unpacked extension when an update adds a permission, so a new permission is a deliberate cross-release operation, not a routine code change.

## Self-update

The updater is a signed, user-driven File System Access install. It does not use release assets and does not add permissions.

- Trust chain: Ed25519 signature over `checksums.json` → archive SHA-256 → per-file SHA-256.
- The public key is compiled into the extension. The private key lives in the `RELEASE_SIGNING_KEY` CI secret and must never be committed.
- The updater downloads from `raw.githubusercontent.com/.../v2/bundles/<version>/`, a host already covered by `host_permissions`. GitHub release assets redirect to a host that is not permitted and sends no CORS headers.
- The install root is proved by `.cor3-install-root.json` (extension id) and `manifest.json` (`name: COR3 Helper 2.0`).
- Files are staged as `.cor3new`, `manifest.json` is committed last, and a pre-commit snapshot is kept in OPFS. A `chrome.storage.local` journal plus post-reload handshake explain interrupted installs.
- The user must choose the folder, grant write access and press install. There is no silent installation.
- Diagnostics contain no absolute paths, extension id, tokens or account data.
- Key rotation is a two-release bridge process; see `src/infrastructure/update/release-public-key.ts` and `src/tools/release/sign.ts`.

Distribution note: this build is distributed via GitHub Releases as an unpacked extension, not through the Chrome Web Store. Chrome Web Store policy is **out of scope** for the current distribution; reopen the store-policy check (ADR O-017) only if a Store submission is planned.

## Extension identity

The build uses its own extension identity and storage namespace. It must not read or overwrite settings or caches from stable releases or other builds.

## Test requirement

Any new logging path must include a test that feeds a token-like value through it and asserts the value is absent from the captured output.

Update-path changes must keep the path-safety, bundle-verification, retry/resume, journal/rollback and diagnostics tests green. A release must pass `npm run check:permissions` before it is published.
