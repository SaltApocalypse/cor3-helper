# COR3 Helper 2.0 — Signed Self-Update Design

- **Status:** Implemented in `2.2.1-salta.381`
- **Scope:** user-driven extension updates for unpacked/developer installs
- **Related:** [Architecture](../../ARCHITECTURE.md), [Modules](../../MODULES.md), [Security](../security.md), [ADR](./cor3-helper-2.0-architecture-decision-record.md)
- **Release artifacts:** `bundles/<version>/{bundle.tar.gz,checksums.json,checksums.json.sig}` on `v2`

---

## 1. Decision

The extension updates itself with a **signed, user-driven File System Access install**:

- the user chooses the extension install folder;
- the extension verifies an Ed25519-signed file list;
- it stages new files beside the old ones, commits them with `manifest.json` last, and reloads;
- a rollback snapshot and install journal make interrupted updates recoverable;
- no new Chrome permissions are added by the updater.

This is intentionally **not** a silent Chrome Web Store update. It is for users who load the extension from a folder (unpacked/developer installs) and explicitly choose to update it.

---

## 2. Runtime structure

```text
update.html (full tab)
  └─ src/contexts/update/index.tsx      composition root
       ├─ UpdateController              state, folder handle, page gestures
       ├─ UpdatePage                    Preact page, no browser APIs
       └─ UpdateInstallService          application orchestration
            ├─ ReleasePort              RawReleaseFetcher
            ├─ BundleCodecPort          WebCryptoBundleCodec
            ├─ InstallTargetPort        FsaInstallTarget
            ├─ JournalPort              InstallJournalStore
            └─ RollbackCachePort        OpfsRollbackCache
```

Why a dedicated tab: `showDirectoryPicker()` and the write-permission prompt require a focused document with real user activation. The side panel loses focus and the picker call fails.

The background worker only opens the tab through `system.openUpdater`; it never performs the install.

---

## 3. Trust chain

```text
Ed25519 signature
  over checksums.json
    → archiveSha256
      → bundle.tar.gz
        → per-file SHA-256
          → install plan
```

- The public key is compiled into the extension (`src/infrastructure/update/release-public-key.ts`). It is never fetched, so a compromised release channel cannot swap the trust root.
- The private key lives only in the `RELEASE_SIGNING_KEY` GitHub Actions secret.
- Verification is single-key by design. `RELEASE_PREVIOUS_PUBLIC_KEY_BASE64` exists only so `sign.ts` can sign a rotation bridge release; the client never accepts the retired key.
- The archive contains no second manifest. `checksums.json` is the only file list, so the signed list and the installed files cannot disagree.

---

## 4. Release artifacts

The updater cannot use GitHub release assets: they redirect to `release-assets.githubusercontent.com`, which is not in `host_permissions` and does not send the required CORS headers. It also cannot add a host permission, because a permission increase disables every existing install.

The release workflow publishes the updater payload to the `v2` branch:

```text
bundles/<version>/
  bundle.tar.gz
  checksums.json
  checksums.json.sig
```

The client reads it through the already-granted host:

```text
https://raw.githubusercontent.com/SaltApocalypse/cor3-helper/v2/bundles/<version>/
```

The GitHub Release itself carries the user-facing `COR3 Helper <tag>.zip` and `SHA256SUMS.txt`. The zip and the tar.gz contain the same `dist/` files at their root; the zip is for manual installs, the tar.gz is for the updater.

### Release flow

1. Tag push matching `package.json.version + cor3Fork.releaseLabel`.
2. Permission freeze check (`scripts/check-permissions.mjs`) before any expensive step.
3. Typecheck, lint, test, build.
4. Build the zip and the deterministic `bundle.tar.gz`.
5. Sign `checksums.json` with `RELEASE_SIGNING_KEY`.
6. Create/update the GitHub Release with the zip and `SHA256SUMS.txt`.
7. Commit `bundles/<version>/` to `v2`.

Signing runs before the GitHub Release is created, so a key mismatch cannot publish a release without an updater bundle. If the signing secret is absent, the workflow skips signing and the updater bundle publish with a notice; the release is still downloadable, but the updater cannot install it.

`release-out/` is ignored by git.

---

## 5. Install directory contract

- A directory is only accepted when it contains `.cor3-install-root.json` with the current `extensionId` and schema 1.
- `manifest.json` must declare `name: "COR3 Helper 2.0"`.
- Every bundle path is validated segment by segment before any handle is resolved:
  - no absolute paths, drive letters or traversal;
  - allowlisted characters, maximum 8 segments and 64 characters per segment;
  - no Windows reserved names, trailing dots or trailing spaces;
  - no duplicate paths, no sentinel collision.
- Writes go through `getDirectoryHandle()` segment walks; the File System Access API has no path-string API, so traversal is blocked structurally as well.
- Files are staged as `<name>.cor3new` siblings. The live files are not touched until staging succeeds.
- `manifest.json` is committed last, so an interrupted commit leaves a coherent older extension rather than a broken one.
- Atomic `move()` is required for the commit; unsupported browsers fail before modifying anything.

---

## 6. Recovery and rollback

- **Rollback snapshot:** before staging, every file that will be overwritten or deleted is copied into OPFS (bounded by `MAX_SNAPSHOT_BYTES`).
- **Journal:** `chrome.storage.local` records `fromVersion`, `toVersion`, phase, files and delete set. It is marked `committed` before the live commit starts.
- **Handshake:** after reload, the page compares the running version with the journal's `toVersion`. A mismatch keeps the journal and snapshot so the user can restore.
- **Restore:** if the commit fails mid-way, the service restores the snapshot with `manifest.json` last; `restore()` also supports a manual restore after a handshake mismatch.
- **No silent install:** the user must pick the folder, grant write access, and press install.

---

## 7. Permission freeze

Chrome disables an unpacked extension when an update increases permissions (`DISABLE_PERMISSIONS_INCREASE`). For a self-updater, that is fatal: the update cannot be installed because the extension is disabled before it can run.

- `.github/permissions-baseline.json` is the frozen surface.
- `scripts/check-permissions.mjs` fails on additions and warns on removals.
- The release workflow runs the check before `npm ci`.
- Adding a permission is a deliberate cross-release operation: update the baseline and ship a bridge release before any release that depends on it.

---

## 8. Key management and rotation

- Current public key: `RELEASE_PUBLIC_KEY_BASE64` in `release-public-key.ts`.
- Private key: `RELEASE_SIGNING_KEY` CI secret, base64 PKCS#8 text.
- `npm run release:rotate-key` generates a new pair and prints the rotation steps.
- A rotation is a two-release operation:
  1. ship a bridge release signed by the old key, carrying the new public key;
  2. after clients have installed the bridge, ship the next release signed by the new key.
- `RELEASE_PREVIOUS_PUBLIC_KEY_BASE64` is non-null only while the bridge is open; the client still verifies with the current key alone.
- Never commit the private key or write it into `release-out/` artifacts.

---

## 9. Security limits and open questions

- The updater replaces extension files on disk. It is not a store-mediated update and does not bypass Chrome's permission model.
- It requires a Chromium browser with File System Access support and a writable install folder.
- The user's install folder must be writable; `Program Files`-style locations are rejected by the browser/OS.
- A release signed by an untrusted key is rejected before any write.
- The diagnostics export contains no absolute paths, extension id, tokens or account data.
- Chrome Web Store policy is out of scope for the current distribution: this build is delivered via GitHub Releases and loaded as an unpacked extension, not submitted to the Store. Reopen O-017 if a Store submission is planned.
- The update page and FSA install flow are unit-tested, but full browser integration still needs manual testing on supported Chromium versions.

---

## 10. Verification

- `npm test` includes install-plan path safety, bundle codec/decoder, release fetcher retries/resume, install service phases/rollback, diagnostics redaction.
- `npm run check:permissions` must pass before a release.
- `npm run release:bundle` produces `release-out/<version>/bundle.tar.gz` and `checksums.json`.
- `npm run release:sign -- sign <checksums> <key-file>` produces `checksums.json.sig`.
- The release workflow performs the same checks and publishes the signed bundle to `v2`.
