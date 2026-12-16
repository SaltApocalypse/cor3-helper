# Modules

This file is the module-level map for the 2.0 implementation on the `v2` branch. It answers “where does this code live?”. Architecture decisions live in the
[ADR](./docs/architecture/cor3-helper-2.0-architecture-decision-record.md); background decomposition is documented in the
[H8 design](./docs/architecture/cor3-helper-2.0-h8-background-decomposition-design.md).

Statuses below mean “implementation exists”, not “v1 parity is verified”.

## Source map

| Layer | Path | Responsibility | Status |
|---|---|---|---|
| Kernel | `src/kernel/` | `Result`, branded IDs, clocks, sleep, shared primitives | Implemented |
| Contracts | `src/contracts/` | Zod boundary schemas: bridge, tab, storage, game, market, jobs, loadout, mail, expeditions, drone, inventory, catalog, update-check, automation state | Implemented |
| Domain | `src/domains/network/` | Network graph, route planning, maintenance filtering, snapshot model | Implemented |
| Domain | `src/domains/loadout/` | Catalog model, calculator, optimizer, PSU policy | Implemented |
| Domain | `src/domains/jobs/` | Job model, market definitions, selector, file types | Implemented |
| Domain | `src/domains/markets/`, `expeditions/`, `drone/`, `inventory/`, `daily-ops/`, `mail/`, `specialists/`, `valuable/`, `minigame/` | Pure feature models and rules | Implemented |
| Application | `src/application/network/` | Snapshot service, discovery, route executor, endpoint lease/mutex, market path/sync | Implemented |
| Application | `src/application/auto-job/` | Job mapping/selection, execution, queue, outcomes, dismissal, snapshots | Implemented |
| Application | `src/application/loadout/`, `inventory/`, `markets/`, `mail/`, `expeditions/`, `drone/`, `daily-ops/`, `specialists/`, `valuable/`, `game/` | Feature use cases and ports | Implemented |
| Application | `src/application/automation/ports.ts` | `SchedulerPort`, `EventPublisher`, `SettingsPort`, clock and run-log ports | Implemented |
| Application | `src/application/catalog/`, `popup/`, `devtools/`, `auth/`, `branch/` | Catalog tooling, UI portals, DevTools portal, auth ports, branch registry service | Implemented |
| Infrastructure | `src/infrastructure/bridge/` | Bridge client/server, Chrome runtime transport, page-world transport | Implemented |
| Infrastructure | `src/infrastructure/browser/` | Chrome tab adapters, popup/DevTools portals and readiness | Implemented |
| Infrastructure | `src/infrastructure/game-ws/` | Socket hub, map mapper, loadout mapper, game-ws adapter | Implemented |
| Infrastructure | `src/infrastructure/storage/` | `chrome.storage.local/session` repositories, versioned stores, settings and caches | Implemented |
| Infrastructure | `src/infrastructure/logging/` | Buffered redacted logger and run-log store | Implemented |
| Infrastructure | `src/infrastructure/update/` | Update checker (GitHub Releases) | Implemented |
| Infrastructure | `src/infrastructure/auth/` | Ephemeral session and tab auth adapter | Implemented |
| Context | `src/contexts/main-world/` | Game socket hub, minigame solvers, page bridge server | Implemented |
| Context | `src/contexts/content/` | Page bridge client, tab-command handlers, QoL DOM automation and the SAI file overlay | Implemented |
| Context | `src/contexts/background/` | Composition root, bridge handlers, automation coordinators, alarms, bootstrap | Implemented |
| Context | `src/contexts/popup/`, `sidepanel/`, `devtools/` | Preact composition roots; `sidepanel/` also serves the detached window via `?mode=window` | Implemented |
| UI | `src/ui/` | Preact components, pages, feature cards, hooks, view models, i18n | Implemented |
| Assets | `src/html/`, `src/libs/` | Popup/side panel/DevTools HTML+CSS; the detached window reuses `sidepanel.html`; vendored msgpack/notepack codecs | Implemented |
| Tooling | `src/tools/` | Catalog CLI and release build-number helper | Implemented |

Automation state conventions (payload schemas, dedupe keys, push-only values, failure
classification) are recorded in
[`docs/architecture/cor3-helper-2.0-automation-state.md`](./docs/architecture/cor3-helper-2.0-automation-state.md).

## Background composition

The background context was split by H8. Each level has one job:

| Path | Responsibility |
|---|---|
| `src/contexts/background/index.ts` | Composition root only: create runtimes, register handlers/lifecycle, start transport |
| `src/contexts/background/composition/core.ts` | Logger, settings, bridge server/transport, event ports, stores |
| `src/contexts/background/composition/game.ts` | Tab adapters and game services (network, market, loadout, jobs, inventory, mail, expeditions, drone) |
| `src/contexts/background/composition/automation.ts` | Coordinator wiring and late-bound ports |
| `src/contexts/background/composition/chrome-scheduler.ts` | The only automation adapter over `chrome.alarms` |
| `src/contexts/background/handlers/*.ts` | Per-domain bridge adapters (system, devtools, settings, network, jobs, inventory, valuable, …) |
| `src/contexts/background/automation/*.ts` | Chrome-free coordinators and helpers for Auto Jobs, Auto Finish, Auto Drone, Auto Expedition, Auto Mail, Auto Daily, Auto Refresh, Valuable and job locks/pipeline |
| `src/contexts/background/alarms.ts` | Declarative alarm route table and Helper Mode clear list |
| `src/contexts/background/messaging.ts` | `chrome.runtime.onMessage`, `tabs.onRemoved`, `onInstalled` |
| `src/contexts/background/bootstrap.ts` | Persisted-state restore, Helper Mode application, scheduler start |

## Automation and loadout pipeline

The Loadout page and automatic File Decryption share one application path:

```text
Loadout page "Apply optimized"
Auto Jobs File Decryption (before take)
        |
        v
LoadoutService.ensure({ ability, target, requiredPower, strategy })
        |
        v
optimizeLoadout()  (owned items + static catalog when available)
        |
        v
apply: unequip old software -> adaptive hardware order -> equip software
        |
        v
verify with retry
```

Key modules:

| Path | Responsibility |
|---|---|
| `src/domains/loadout/optimizer.ts` | Candidate generation, best/weakest selection, PSU post-processing |
| `src/domains/loadout/psu-policy.ts` | `MaxPowerPsuPolicy` and the policy interface |
| `src/application/loadout/service.ts` | `canSatisfy` (read-only preflight) and `ensure` (apply + verify); policy-keyed capability cache, adaptive hardware order, plan/step diagnostics |
| `src/application/auto-job/execution-service.ts` | Decrypt flow, pre-take decrypt loadout, completion retry |
| `src/contexts/background/composition/automation.ts` | Wires the decrypt hook and maps loadout failures to job outcomes |
| `src/contexts/background/automation/job-preflight.ts` | Prevents taking jobs with no owned DECRYPT/HACK plan |

Behavior note: a known decrypt file type (for example `.xvct`) is planned exactly. The unrelated-software fallback is only used when the file type is unknown.

## UI composition

| Path | Responsibility |
|---|---|
| `src/ui/app/SidePanelApp.tsx` | Layout, page switch and hook composition only |
| `src/ui/app/hooks/` | Per-domain side-panel state, portal calls and polling (`usePolling`) |
| `src/ui/app/panels/` | Overview, Progress, Game, Settings, Developer, Automation panels |
| `src/ui/app/view-models/` | Pure UI calculations with unit tests |
| `src/ui/components/` | Shared panel shell (`PanelCard`), sortable panel groups, status widgets, modals and controls |
| `src/ui/pages/` | Detailed feature pages |
| `src/ui/features/` | Automation cards and reusable feature UI |
| `src/ui/devtools/` | DevTools panel and offline log viewer |

### Layout and control dimensions

[`src/html/ui-metrics.css`](src/html/ui-metrics.css) is the shared source for layout dimensions in the sidebar, toolbar popup, standalone window and DevTools.

| Area | Standard |
|---|---|
| Spacing | 4 px between related labels or tabs, 8 px between controls and list rows, 12 px within and between panels, 16 px at the page edge. Use 2 px and 6 px for dense metadata and inline details. Standalone windows at least 760 px wide use a 24 px inset. |
| Controls | Text buttons, refresh icons, fields and tabs use a 32 px minimum height. Use `ActionButton` with `size="compact"` for secondary actions in tight rows, with a 24 px minimum height. Collapsers and switches use 28 px hit areas. Inline help uses a 16 px visual square with a 24 px pointer target. Text buttons can grow to fit translated text. |
| Surfaces | Controls, nested sections, panels and dialogs use 6, 8, 10 and 12 px radii respectively. Use the panel inset for primary card headers and bodies. Let the parent stack own spacing when it already defines a gap. |
| Narrow sidebar | At widths up to 345 px, reduce the page inset from 16 to 12 px and display market tabs in two columns. Use wrapping action rows and keep the toolbar's navigation scroll inside its own row. |
| Dialogs | Limit width to 440 px with at least 16 px on either side, and align header and body content to the same inset. |

Use existing metric variables in new component styles. Keep dense display elements such as badges, stock thumbnails and meters sized for their content. Verify both English and Chinese at 320 and 360 px when changing shared layout.

Warehouse batch sales use a fresh preview in the confirmation dialog. The portal sends the reviewed plan key, and the inventory service compares it with the current sale plan before sending any item sales. The background shares a lock across manual sales and warehouse sorts.

## Boundaries

- Domain code has no browser/game APIs (`chrome`, `window`, `document`, WebSocket, fetch, IndexedDB).
- Application depends on ports, not concrete infrastructure.
- UI components use Preact and do not call `chrome.*` or game APIs directly.
- External data is validated with Zod at the boundary.
- No persisted bearer token.
- No static path table.
- Vendor JavaScript is limited to `src/libs/`; all other source is TypeScript.

## Current verification and known gaps

- Last verified: 2026-12-16, build `2.2.5-salta.396`.
- `npm run typecheck`, `npm run lint`, `npm test` (153 files / 1332 tests) and `npm run build` pass.
- No domain/application imports of `chrome`, `window`, `document`, WebSocket, fetch or IndexedDB; an architecture-boundary test enforces this and the UI layer rules.
- Persisted stores now use versioned envelopes with idempotent migrations (H9).
- Release builds are tag-driven: `version` + `releaseLabel` determine the tag, and CI publishes `COR3 Helper v<version>-salta.zip`.
- Known gaps: H4 still needs a real `catalog/item-catalog.json` artifact (the loader now merges); H10 still needs background/content/portal and UI rendering tests; M7 unused settings remain open; O-016 settings sync remains a proposal.
- Runtime logs (`*.log`) and `dist-tools/` are ignored by git and must not be committed.

## See also

- [Architecture](./ARCHITECTURE.md)
- [Architecture decisions](./docs/architecture/cor3-helper-2.0-architecture-decision-record.md)
- [H8 background decomposition](./docs/architecture/cor3-helper-2.0-h8-background-decomposition-design.md)
- [Settings sync assessment](./docs/architecture/cor3-helper-2.0-settings-sync-assessment.md)
