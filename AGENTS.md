# AGENTS.md — cor3-helper (v2)

## Current branch

`v2` is the 2.0 rewrite branch. The v1 implementation is no longer present in the working tree; it remains available in git history (`main`, `experimental`, and the `v2` ancestry).

- All extension source lives under `src/`.
- v1 is a behavior reference only. Do not reintroduce v1 source or its static path table.
- The development build writes to `dist/`.

## Commands

```bash
npm run typecheck       # strict TypeScript check
npm test                # Vitest
npm run lint            # oxlint src
npm run build           # build extension -> dist/
npm run build:min       # minified build -> dist/
npm run bump:build      # increment cor3Fork.build in package.json
npm run check:permissions  # fail on manifest permission increases
npm run release:bundle     # deterministic updater archive + checksums
npm run release:sign       # sign/verify release checksums (private key required)
```

## Build number

Every change to extension source must increment `cor3Fork.build` in `package.json` with `npm run bump:build`, then rebuild so `dist/manifest.json` carries the new `version_name` (`<version>-<releaseLabel>.<build>`).

- The counter is how local builds are told apart; without it two different builds load as the same extension version and a stale `dist/` is indistinguishable from a fresh one.
- Docs-only changes do not need a bump. Anything under `src/` does.
- Release tags use the tag version without the local counter.

## Hard rules

1. All new source is TypeScript (`.ts`/`.tsx`). Do not add new `.js` source.
2. Domain code must not import `chrome`, `window`, `document`, WebSocket, fetch, or IndexedDB.
3. Application code depends on ports, not concrete infrastructure.
4. UI components use Preact and do not call browser/game APIs directly.
5. Validate external data with Zod at the boundary only.
6. Do not persist bearer tokens.
7. Redact tokens, JWTs, cookies, and session IDs from logs/exports.
8. Do not use a global event bus or service locator.
9. Do not edit architecture decisions silently; add an ADR/open item instead.
10. Do not recreate the v1 static path table in new code.
11. Every change under `src/` bumps `cor3Fork.build` before the final build.
12. Never commit the release private key. `RELEASE_SIGNING_KEY` is a CI secret; the public key is compiled into `src/infrastructure/update/release-public-key.ts`.
13. Do not add a manifest permission without updating `.github/permissions-baseline.json` and shipping a bridge release. A permission increase disables existing self-updating installs.
14. Self-update changes must keep the signed-bundle, path-safety, journal/rollback and diagnostics tests green.

## Architecture

See:

- `ARCHITECTURE.md`
- `MODULES.md`
- `docs/architecture/cor3-helper-2.0-architecture-decision-record.md`
- `docs/architecture/cor3-helper-2.0-self-update-design.md`
- `docs/architecture/cor3-helper-2.0-h8-background-decomposition-design.md`
- `docs/architecture/cor3-helper-2.0-settings-sync-assessment.md`

Historical audits and the full v1 feature inventory are kept outside the repository; use `ARCHITECTURE.md`, `MODULES.md` and the ADR for current guidance.

Background context composition and per-domain modules:

- `src/contexts/background/index.ts` (composition root)
- `src/contexts/background/handlers/` (bridge adapters)
- `src/contexts/background/automation/` (automation coordinators)
- `src/contexts/background/composition/` (runtime wiring)

## Definition of done

- typecheck passes
- tests pass
- lint passes
- build passes
- `cor3Fork.build` bumped for any `src/` change, and `dist/manifest.json` rebuilt from it
- `npm run check:permissions` passes for any manifest/release change
- self-update changes pass the bundle/signature/path-safety/journal/diagnostics tests
- behavior parity is checked for any replaced feature
- docs/ADR updated for cross-cutting changes
