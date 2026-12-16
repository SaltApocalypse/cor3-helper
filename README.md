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
- CI runs typecheck, lint, Vitest and the build on pull requests to `v2`
- Known gaps: the static catalog artifact still needs a real module dump, and background/content/portal plus UI rendering tests remain incomplete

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

## Release

Releases are tag-driven and default to a GitHub Release draft. See the [release procedure](./CONTRIBUTING.md#release).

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
| `npm run bump:build` | Increment `cor3Fork.build` after changing extension source |
| `npm run catalog` | Build/validate the static item catalog CLI |

## Project structure

```
src/
  kernel/          Result, IDs, clocks, shared primitives
  contracts/       Zod boundary schemas (bridge, storage, game, tab)
  domains/         Pure domain model and rules
  application/     Use cases and ports
  infrastructure/  Chrome, storage, WebSocket and logging adapters
  contexts/        background, content, main-world, popup, sidepanel, devtools
  ui/              Preact components, hooks, view models, i18n, update page
  html/            Popup / side panel / DevTools / update HTML and CSS
  tools/           Catalog CLI, release tooling and developer tooling
build.js           esbuild build script
manifest.json      Manifest V3 source (version injected at build time)
```

`dist/` is generated and ignored by git.

## Documentation

- [Architecture and module map (Chinese)](./docs/architecture/README.md)
- [Static catalog generation](./catalog/README.md)

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md) and [AGENTS.md](./AGENTS.md) for the project rules, module boundaries and definition of done.

## Disclaimer

This extension is not affiliated with, partnered with, or endorsed by cor3.gg, Fragmentary Order, or Rant Gaming Studios.

Automation may be detectable by the game's developers and could put your account at risk. Understand what a feature does before enabling it. The authors assume no liability for consequences of use.

## License

See [LICENSE](./LICENSE).
