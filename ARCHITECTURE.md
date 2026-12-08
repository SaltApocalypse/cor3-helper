# Architecture

## Status

The project is on the `v2` branch and contains the 2.0 rewrite. v1 is no longer in the working tree; it remains available in git history as a behavior reference.

Last verified: 2026-12-08 at build `2.2.0-salta.376`. Typecheck, lint, Vitest (155 files / 1337 tests) and build pass. Known gaps: H4 (static catalog dump), H10 (background/content/portal and UI rendering tests), M7 (unused/reserved settings) and O-016 (settings sync decision).

Authoritative decisions:

- [`cor3-helper-2.0-architecture-decision-record.md`](./docs/architecture/cor3-helper-2.0-architecture-decision-record.md)
- [`cor3-helper-2.0-self-update-design.md`](./docs/architecture/cor3-helper-2.0-self-update-design.md)

## Runtime contexts

```text
MAIN world       content-early + injected game engines
ISOLATED world   content bridge + DOM automation + SAI overlay
Service worker   background scheduler
Extension UI     Preact popup / side panel / detached window / DevTools
Update page      dedicated full tab for the signed self-update flow
```

Every cross-context message uses a typed, versioned envelope. No new global `window.__cor3*` state is allowed. Cross-context messages are validated with Zod at the receiving boundary.

## Layers

```text
Presentation (Preact UI)
        ↓
Application use cases
        ↓
Domain
        ↑
Infrastructure adapters
        ↑
Context composition roots
```

Rules:

- Domain is pure TypeScript; no `chrome`, `window`, DOM, WebSocket, fetch, or IndexedDB.
- Application depends on ports and domain; not concrete infrastructure.
- UI does not call browser/game APIs directly.
- Infrastructure implements ports and validates external data with Zod.
- Contexts are the only composition roots.
- Use manual dependency injection; no service locator or global event bus.
- Expected failures use `Result<T, E>`; unexpected failures throw.

## Automation and loadout

Automation coordinators live in `src/contexts/background/automation/` and are Chrome-free; they receive scheduler, settings, clock, event and store ports. The Loadout page and automatic File Decryption both call the same `LoadoutService`/`optimizeLoadout` path, so “recommended loadout” and decrypt loadouts cannot drift into different optimizers.

A known decrypt target is planned exactly from owned software. The unrelated DECRYPT fallback is reserved for unknown file types. Hardware is installed in an order that keeps the current CPU/GPU draw within the target PSU, and File Decryption applies its plan before the job is taken. When `catalog/item-catalog.json` is present, its definitions are merged with the runtime catalog (runtime wins by id); without it, the runtime catalog is used unchanged.

## Self-update

The updater is a signed, user-driven File System Access install for unpacked/developer installs. It never runs silently, never adds Chrome permissions, and never uses GitHub release assets (they redirect to a host that is not permitted and sends no CORS headers).

```text
Ed25519 signature over checksums.json
  → archive SHA-256 → bundle.tar.gz
  → per-file SHA-256 → install plan
```

- `src/contexts/update/` composes the dedicated `update.html` tab; the folder picker and permission prompt need a focused document and real user activation.
- `src/application/update/` contains the install plan, staged/commit/rollback service and diagnostics.
- `src/infrastructure/update/` fetches the bundle from the `v2` `bundles/<version>/` path and verifies/decodes it; `src/infrastructure/browser/` owns the FSA/OPFS adapters.
- The install root is proved by `.cor3-install-root.json` (extension id) and `manifest.json` (`name: COR3 Helper 2.0`). Files are staged as `.cor3new`, committed with `manifest.json` last, and snapshotted into OPFS before the commit.
- A `chrome.storage.local` journal and a post-reload handshake explain interrupted or mismatched installs; a snapshot can be restored without a network round trip.
- `.github/permissions-baseline.json` and `scripts/check-permissions.mjs` freeze the permission surface. Adding a permission disables existing installs, so it is a deliberate cross-release operation.
- The release workflow publishes the signed bundle to `v2` and attaches only the zip plus `SHA256SUMS.txt` to the release.

See [`cor3-helper-2.0-self-update-design.md`](./docs/architecture/cor3-helper-2.0-self-update-design.md) for the full trust chain, key rotation and recovery rules.

## Source layout

```text
src/kernel/          Result, IDs, clocks, version comparisons
src/contracts/       bridge, game, storage, tab and self-update schemas
src/domains/         network, loadout, jobs, markets, expeditions, inventory, daily-ops
src/application/     use cases and ports (including update/install planning)
src/infrastructure/  Chrome, storage, WebSocket, logging, FSA/OPFS and update adapters
src/contexts/        main-world, content, background, popup, sidepanel, devtools, update
src/ui/              Preact components, hooks, view models, i18n and the update page
src/html/            popup/side-panel/DevTools/update HTML and CSS (the detached window reuses sidepanel.html)
src/tools/release/   deterministic bundle packer and Ed25519 signing tools
```

The 2.0 source was promoted from the transitional workspace to the root `src` layout on the `v2` branch; legacy v1 source was removed from the working tree.

## Approved technology

- Strict TypeScript
- Zod at external boundaries
- Preact + TypeScript UI
- esbuild
- Vitest
- GitHub Actions CI (typecheck, lint, test, build)
- WebCrypto Ed25519 verification, File System Access, OPFS
- Deterministic tar.gz bundling plus `DecompressionStream` decoding
- Release identity (`COR3 Helper 2.0`, shared by local and release builds)

## Release

Releases are tag-driven. `package.json.version` plus `cor3Fork.releaseLabel` must equal the pushed tag (`v<version>-<releaseLabel>`). The release workflow:

1. freezes the permission surface (`scripts/check-permissions.mjs`);
2. runs typecheck, lint and tests;
3. verifies the version and manifest identity;
4. builds `dist/`, the user-facing zip and `SHA256SUMS.txt`;
5. builds the deterministic updater `bundle.tar.gz` and `checksums.json`;
6. signs `checksums.json` with the `RELEASE_SIGNING_KEY` secret;
7. publishes the GitHub Release and commits `bundles/<version>/` to `v2` for the updater.

Local builds use `<version>-salta.<build>` and releases use `<version>-salta`; both share the same extension key. If the signing secret is absent, the updater bundle publish is skipped and the release is download-only.

## Security

- Do not persist bearer tokens.
- Content mediates authenticated game/API calls.
- Redact Authorization/JWT/cookie/session fields from logs, snapshots, and exports.
- The 2.0 build uses a dedicated extension identity shared by local and release builds. Migration from v1 remains open (O-002).
- The updater trusts only the Ed25519 public key compiled into the build; the private key lives in the `RELEASE_SIGNING_KEY` CI secret and is never committed.
- The updater never installs without a user-selected folder, write permission and an explicit install action. It verifies the signed checksums before staging and writes `manifest.json` last.
- Adding a manifest permission disables existing installs; update `.github/permissions-baseline.json` only as a deliberate cross-release change.

## Commands

```bash
npm run typecheck
npm test
npm run lint
npm run check:permissions   # frozen permission surface
npm run build               # extension -> dist/
npm run release:bundle      # deterministic updater archive + checksums
npm run release:sign        # sign checksums (requires the private key)
npm run release:rotate-key  # generate a rotation key pair
```
