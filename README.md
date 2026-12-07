# COR3 Helper 2.0 — Salta Fork

**English** · [简体中文](./README.zh-CN.md)

A Chrome extension for [cor3.gg](https://cor3.gg) that monitors markets, jobs, expeditions, daily ops, inventory and loadout, and provides optional automation.

This branch (`v2`) contains the **2.0 release line**. It is not the stable v1 extension.

> **Personal fork:** [SaltApocalypse/cor3-helper](https://github.com/SaltApocalypse/cor3-helper), based on [Femtoce11/cor3-helper](https://github.com/Femtoce11/cor3-helper). This is not an official upstream release.
>
> - Fork releases: <https://github.com/SaltApocalypse/cor3-helper/releases>
> - Upstream project: <https://github.com/Femtoce11/cor3-helper>

## Status

- Version: `package.json` `version` + `cor3Fork.releaseLabel` for releases; local builds append `cor3Fork.build`
- Branch: `v2`
- Architecture: typed, layered 2.0 rewrite (domain / application / infrastructure / contexts)
- Build output: `dist/` (Manifest V3)
- Verification: typecheck, lint, Vitest (155 files / 1335 tests) and build pass at `2.2.0-salta.374`; CI runs the same checks on pull requests
- Known gaps: the static catalog artifact still needs a real module dump, background/content/portal plus UI rendering tests remain incomplete, and the signed self-update flow still needs live browser validation

## Requirements

- Node.js 24+
- npm 11+
- Chrome 120+ (Chromium; the full UI can run in the side panel or a detached window)

## Build

```bash
npm install
npm run build       # -> dist/
```

Load the extension:

1. Open `chrome://extensions`
2. Enable **Developer mode**
3. Choose **Load unpacked** and select the `dist/` directory
4. Open <https://cor3.gg>

Minified build:

```bash
npm run build:min
```

## Self-update

For unpacked/developer installs, the extension includes a signed, user-driven updater:

1. Open the updater from Settings or the welcome popup.
2. Choose the extension install folder and grant write permission.
3. The updater verifies an Ed25519-signed `checksums.json`, downloads `bundle.tar.gz` from the `v2` branch, stages the files and reloads.

The updater never runs silently, never adds Chrome permissions and never uses GitHub release assets (their redirect host is not permitted). It requires a Chromium browser with File System Access support and a writable install folder. See [Self-update design](./docs/architecture/cor3-helper-2.0-self-update-design.md) for the trust chain, rollback and key rotation details.

## Release

Releases are tag-driven. Set `package.json` `version`, push a matching tag, and GitHub Actions builds and publishes `COR3 Helper v<version>-salta.zip` plus `SHA256SUMS.txt`. The same workflow builds and signs the updater bundle and publishes it under `bundles/<version>/` on `v2`.

```bash
# package.json: "version": "2.2.0"
git add package.json
git commit -m "chore(release): v2.2.0-salta"
git tag v2.2.0-salta
git push origin v2
git push origin v2.2.0-salta
```

The tag must equal `<version>-<cor3Fork.releaseLabel>`. Local builds use `<version>-salta.<build>`; releases use `<version>-salta`. Both use the `COR3 Helper 2.0` identity and extension key.

The updater bundle is signed with the `RELEASE_SIGNING_KEY` CI secret. If the secret is missing, the release workflow skips the updater bundle and the release is download-only.

## Scripts

| Command | Purpose |
|---|---|
| `npm run build` | Build the extension into `dist/` |
| `npm run build:min` | Minified build |
| `npm run typecheck` | Strict TypeScript check |
| `npm run lint` | oxlint over `src/` |
| `npm test` | Vitest unit tests |
| `npm run format` | Format source with Prettier |
| `npm run clean` | Remove `dist/` and `dist-tools/` |
| `npm run bump:build` | Increment `cor3Fork.build` for a functional update |
| `npm run check:permissions` | Fail if `manifest.json` adds a permission not in the frozen baseline |
| `npm run release:bundle` | Build the deterministic updater `bundle.tar.gz` + `checksums.json` |
| `npm run release:sign` | Sign/verify release checksums with Ed25519 |
| `npm run release:rotate-key` | Generate a release key pair and print rotation steps |
| `npm run catalog` | Build/validate the static item catalog CLI |

## Project structure

```
src/
  kernel/          Result, IDs, clocks, shared primitives
  contracts/       Zod boundary schemas (bridge, storage, game, tab)
  domains/         Pure domain model and rules
  application/     Use cases and ports
  infrastructure/  Chrome, storage, WebSocket and logging adapters
  contexts/        background, content, main-world, popup, sidepanel, devtools, update
  ui/              Preact components, hooks, view models, i18n, update page
  html/            Popup / side panel / DevTools / update HTML and CSS
  tools/           Catalog CLI, release bundling/signing and developer tooling
build.js           esbuild build script
manifest.json      Manifest V3 source (version injected at build time)
```

`dist/` is generated and ignored by git.

## Documentation

- [Architecture](./ARCHITECTURE.md)
- [Module status](./MODULES.md)
- [Architecture decision record](./docs/architecture/cor3-helper-2.0-architecture-decision-record.md)
- [Self-update design](./docs/architecture/cor3-helper-2.0-self-update-design.md)
- [H8 background decomposition design](./docs/architecture/cor3-helper-2.0-h8-background-decomposition-design.md)
- [Settings sync assessment](./docs/architecture/cor3-helper-2.0-settings-sync-assessment.md)
- [Static catalog generation](./catalog/README.md)
- [Security notes](./docs/security.md)

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md) and [AGENTS.md](./AGENTS.md) for the project rules, module boundaries and definition of done.

## Disclaimer

This extension is not affiliated with, partnered with, or endorsed by cor3.gg, Fragmentary Order, or Rant Gaming Studios.

Automation may be detectable by the game's developers and could put your account at risk. Understand what a feature does before enabling it. The authors assume no liability for consequences of use.

## License

See [LICENSE](./LICENSE).
