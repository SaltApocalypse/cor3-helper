# COR3 Helper 2.0 — v1 Feature Inventory & Technical Debt Report

- **Repository:** `/mnt/x/Software/cor3-helper`
- **Scope:** v1 (git history, behavior oracle) vs v2 (`src/`, branch `v2`)
- **Method:** static source review of popup, content scripts, MAIN-world hooks, background scheduler, bridge contracts, tests, build/release config, and architecture docs
- **Status legend for v1 → v2:** `Implemented` = equivalent user capability exists; `Partial` = core exists but visible scope/behavior differs; `Missing` = no counterpart found; `Unknown` = cannot confirm without runtime QA
- **Caveat:** this is not a runtime parity sign-off. The 2.0 release line is complete; local builds use `<version>-salta.<build>`. Historical sections retain their original development labels.
- **Last verified:** 2026-12-06 against build `2.0.18-salta.355`
- **Current verification:** `npm run typecheck`, `npm run lint`, `npm test` (142 files / 1202 tests) and `npm run build` all pass.

## Current completion snapshot (build `2.0.18-salta.355`)

| Metric | Value |
|---|---|
| TypeScript/TSX source files | 490 (including 135 test files) |
| Files under `src/` | 499 (vendored JavaScript is limited to `src/libs/`) |
| v1 parity rows with a status | 147 |
| Implemented / improved | 89 |
| Partial | 37 |
| Missing | 20 |
| Replaced by a different v2 surface | 1 |
| v2-only additions | 14 |

In percentage terms, about 61% of parity rows are implemented/improved, 25% partial and 14% missing (rounded).

Reading the numbers:

- The **automation core** (Auto Jobs/Auto Finish/Auto Jobs scheduling, loadout, Auto Expedition, Auto Drone, Auto Mail, Auto Daily, Valuable Seller) exists and is wired end to end.
- Most **Partial** rows are narrower UI scope (per-market refresh, market lot tables, debug-console filters, timers), not missing automation.
- Most **Missing** rows are v1 presentation/polish features: 10-theme system, pinned timers, market item INFO popup, Valuable Seller result tables, game-version notices and settings sync.
- The remaining engineering risk is concentrated in **H4** (static catalog artifact), **H10** (background/content/portal and UI tests), **M7** (unused settings) and **O-016** (settings sync). Part 6 records the loadout/decryption fixes; Part 7 records the dev.230 hardening pass; Part 8 records the dev.231 release pipeline.

---

# Part 1 — v1 User-Facing Feature Inventory

## 1. Popup Shell, Header, Localization, Theme

| Feature | v1 entry points | v2 status | v2 evidence / notes |
|---|---|---|---|
| Brand header (logo + COR3 Helper) | `src/html/popup.html` header row | **Implemented** | `src/ui/components/BrandHeader.tsx`; adds `SaltA Fork` subtitle |
| Pop-out window (v1: 360×700 Chrome popup) | `#popOutBtn`, `src/popup/panel-controls.js` | **Implemented** | `ChromePopupPortal.openWindow()` opens `sidepanel.html?mode=window` as a 430×800 popup, focuses an existing one, and is exposed in `WelcomeApp.tsx` and the side-panel header. Wide multi-column layout is still not implemented |
| Open as side panel | `#sidePanelBtn`, `src/popup/panel-controls.js` | **Implemented** | `WelcomeApp.tsx` → `portal.openSidePanel()` |
| Refresh All (daily → markets → expeditions → inbox → mercenaries → archive → loadout) | `#refreshAllBtn`, `src/popup/refresh-all.js` | **Missing** | Only “Refresh all jobs” exists in `AutoJobsCard.tsx` |
| Per-section refresh (daily, each market, expeditions, archive, drone, inventory, loadout) | `src/popup/refresh-all.js`, feature modules | **Partial** | Expedition/drone refresh buttons in `AutoExpeditionCard.tsx`; inventory/loadout reload only on mount/action |
| Language selector (English / 简体中文) | `#langToggleBtn`, `#langDropdown`, `src/popup/i18n.js` | **Implemented** | Settings select; `src/ui/i18n.ts` + `i18n-messages.ts`. v2 auto-detects browser language once. v1 also has server-error translation maps (`ERROR_ZH`); v2 does not |
| Theme system (10 popup themes) | `#themeToggleBtn`, `#themeDropdown`, `src/popup/theme.js` | **Missing** | No theme setting or theme CSS in v2; single dark theme |
| Helper-Only Mode | `#helperModeToggle`, `src/popup/helper-mode.js` | **Implemented** | Enabled by default on fresh installs; hard-disables every automation, stops Auto Jobs/Auto Refresh market activity, and hides the Automation tab. The background snapshots the switches in `helperModeSaved` and restores them after typed consent. Adds a typed consent/warning modal |
| Version display (extension/web/system/patch) | `#versionInfoSection`, `src/popup/version-info.js` | **Partial** | v2 shows manifest version in Settings footer only; no game web/system/patch tracking |
| Check for Updates | `#checkUpdateBtn`, `#updateResult`, `version-info.js` | **Partial** | `src/infrastructure/update/update-checker.ts` checks `package.json` on GitHub; UI in `SettingsPage.tsx`. Extension only, no game version comparison |
| Website-updated notices | `#webVersionNotice`, `#systemVersionNotice`, `#patchVersionNotice` | **Missing** | No game-version keys or notices |
| Fork/upstream links | `src/popup/fork-config.js` | **Implemented** | `ui/app/fork-info.ts`; Settings footer Fork/Releases/Issues/Upstream |
| Footer status text | `#status`, `src/html/popup.html` | **Replaced** | Header chips `OK/OFFLINE`, `AUTH/NEEDS REFRESH`, `ENDPOINT` in `AppShell.tsx` |
| Last-updated timestamps | `src/popup/timestamps.js`, `.last-updated` DOM ids | **Missing** | No per-section timestamps; only market/snapshot ages |
| Popup/side-panel layout | `src/popup/panel-controls.js` | **Partial** | v2 toolbar popup is a launcher; full workspace is side-panel-only |
| Welcome launcher | v1 popup was the full UI | **Implemented (v2-only)** | `WelcomeApp.tsx` |
| Settings export/import/reset | No v1 equivalent | **Implemented (v2-only)** | `SettingsPage.tsx`; `settings.export/import/reset` in background |
| Session panel | Scattered in v1 | **Implemented (v2-only)** | Auth/endpoint/snapshot/readiness in `SettingsPage.tsx` |
| Developer mode toggle | No visible v1 toggle | **Implemented (v2-only)** | Settings; defaults on |
| Related community links | v1 only fork/upstream links | **Implemented (v2-only)** | Game, site, Discord, X, community guide |

## 2. Overview, Markets, Jobs, Auto-Job Solver

| Feature | v1 entry points | v2 status | v2 evidence / notes |
|---|---|---|---|
| Market panels (HOME/D4RK/SOYUZ/USOL: credits, reputation, reset, items, jobs) | `#marketsPanelSection`, `src/popup/markets.js` | **Partial** | Four job markets + reputation UI; market lots are mapped but not rendered |
| Collapsible market panels | `market-toggles.js` | **Implemented** | Market tabs + collapsible lists via `JobMarketList.tsx` |
| Market items list + INFO popup | `renderMarketInto`, `showMarketInfoPopup` | **Missing** | No lot list or item-detail modal |
| Market jobs list (status/server/reward/penalty) | `markets.js` | **Partial** | `JobMarketList.tsx` shows status/server/reward/reputation. v2 sorts by status then name; v1 sorted by server. Normal rows omit deposit/penalty |
| Market reputation/credits | `markets.js` | **Partial** | Progress page shows all four reputations; Overview shows home credits only |
| Market availability warnings (blocker server/maintenance) | `render*Market` in `markets.js` | **Partial** | Error text + maintenance list; no per-market blocker banner |
| Per-market refresh | `#refresh*MarketBtn` | **Partial** | Only global “Refresh all jobs” |
| Per-market failed-job cleanup | `#cleanup*MarketBtn` | **Partial** | Only global auto-submit, no per-market manual cleanup |
| Submit failed/expired jobs | v1 manual per-market cleanup | **Partial / improved** | `autoDismissFailedJobsEnabled`, toggle + background cleanup; v2 submits game-reported failed/expired jobs automatically |
| Auto Update Markets | `#autoUpdateMarketsToggle`, `src/content/auto-update-markets.js` | **Partial** | No setting; Auto Jobs scheduler refreshes at interval/reset |
| Auto-refresh jobs at reset | `#autoRefresh*`, `src/content/auto-refresh.js`, pinned timers | **Partial** | Global scheduler only; no per-market Auto checkbox |
| Pinned timers (daily/markets/expedition/drone) | `#pinnedTimersSection`, `pinned-timers.js` | **Missing** | Overview has unpinnable timers; no `pinnedTimers` setting |
| Auto Job Solver UI toggle | `#autoJobSolverToggle` | **Implemented with difference** | Auto Jobs card always rendered; Helper Mode hides the tab |
| Job market tabs | `#autoJobsTabHome` etc. | **Implemented** | `JobMarketList.tsx` |
| Job type filters (9 types, per-market, select all) | `autoJobsSelectedTypes`, `auto-job-solver-ui.js` | **Partial** | Global `autoCompleteJobTypes` checkboxes + per-job manual selection; no per-market type matrix |
| Start/stop selected jobs, progress, cancellation | `#autoJobsStartBtn` | **Implemented** | `AutoJobsCard.tsx`, `application/auto-job/queue.ts` |
| Auto Finish All Jobs (reset scheduling, retries, maintenance-aware) | `#autoFinishAllJobsToggle`, `src/background/auto-finish-jobs.js` | **Implemented** | `runAutoFinish`, `scheduleNextAutoJobsRefresh`, retry/deferred logic |
| Debug console (Jobs + Logs tabs, copy all) | `#autoJobsDebugConsole`, `#copyAllLogsBtn` | **Partial** | Merged “Status and report” + debug console; no separate job table |
| Job history / locks | `autoJobsTracker`, `autoJobsLockedJobs` | **Implemented** | Persisted history store + locks; history is shown under Extension Status on the Overview page |
| 9 supported job types | `src/auto-job-solver/solvers.js` | **Implemented** | `domains/jobs/model.ts`, `execution-service.ts` |
| Path-through/maintenance/auto loadout | `steps.js`, `helpers.js`, `shared/loadout-resolver.js` | **Implemented with caveat** | Dynamic routing + capability preflight. File Decryption takes the job first, routes/accesses the target, then applies a targeted DECRYPT plan before decrypting; a known file type never falls back to unrelated DECRYPT software. Job ordering differs (live route length vs v1 furthest-first table) |
| Overview activity/credits/market summary/timers | No single v1 panel | **Implemented (v2-only)** | `OverviewPage.tsx` |
| Progress page (network + market reputation) | No v1 page | **Implemented (v2-only)** | `ProgressPage.tsx` |

## 3. Expeditions / Mercenaries

| Feature | v1 entry points | v2 status | v2 evidence / notes |
|---|---|---|---|
| Mercenaries / Drone mode tabs | `#expModeTabs` | **Implemented** | `AutoExpeditionCard.tsx` |
| Active expedition cards (location/status/merc/cost/risk/insurance/timer/pin/reward container) | `#expeditionInfoContainer`, `expeditions.js` | **Partial** | Location/merc/status/ETA/cost/risk; missing insurance, elite badge, reward-container preview, pin |
| Archived expeditions (outcome/faction/loot images/time) | `archived-expeditions.js` | **Partial** | Ready/archived merged into active list; no dedicated archive or loot detail |
| Mercenary Auto Expedition (select/launch/pay/claim) | `#autoSendMercenaryToggle`, `content/auto-send.js`, `ws-relay.js` | **Implemented** | `AutoExpeditionCard.tsx`, `runAutoExpedition`, `ExpeditionService` |
| Auto-select mercenary | `ws-relay.js` | **Implemented with differences** | Configurable mode/order; default `core, usol, usol-elite` vs v1 elite→USOL→CORE |
| Insurance | `#mercInsuranceToggle` | **Implemented** | `mercInsuranceEnabled` |
| Maximum mercenary price | No v1 UI | **Implemented (v2-only)** | `mercMaxPriceEnabled/mercMaxPrice` |
| Minimum credits / stop below | No v1 UI | **Implemented (v2-only)** | `mercMinCreditsEnabled/mercMinCredits` |
| Mercenary market order | Fixed v1 policy | **Implemented (v2-only configurable)** | `mercMarketOrder` |
| In-mission decisions | v1 always aggressive | **Implemented with difference** | Policy select, default **off** |
| Preparation flow | v1 ~10 s wait | **Implemented with difference** | Explicit 30 s preparation + cancel |
| Payout / open reward container | `open.container` | **Implemented** | `ExpeditionService.payout` |
| Rewards to mailbox | `mail.js` | **Implemented** | Payout → `runAutoMail()`; see mailbox scope caveat |
| Mercenary warnings/pause reasons | `#mercWarning` | **Partial** | Last-run/error text; no full pause taxonomy banner |
| Expedition location/goal | v1 hardcoded names | **Implemented with difference** | Static ID profiles in `domains/expeditions/profiles.ts`, read-only UI |

## 4. Personal Drone

| Feature | v1 entry points | v2 status | v2 evidence / notes |
|---|---|---|---|
| Drone status card (durability/battery/repair/destroyed/ETA) | `#personalDroneContainer`, `drone.js` | **Implemented** | `AutoExpeditionCard.tsx` bars/countdowns |
| Active drone mission | `#droneActiveContainer` | **Partial** | Location/mission/risk/battery/duration; no pin |
| Archived drone missions + loot | `#droneArchivedContainer` | **Partial** | Archived IDs mapped; not rendered |
| Auto drone expedition | `#autoDroneToggle`, `content/drone.js` | **Implemented** | `application/drone/auto.ts`, `runAutoDrone`; fixed target |
| Auto repair | v1 fixed threshold | **Implemented with config** | `droneRepairEnabled`, threshold, repair-on-charge |
| Repair while charging | v1 implicit | **Implemented (v2-only setting)** | `droneRepairOnCharge` |
| Drone decision policy | v1 always aggressive | **Implemented with difference** | Policy select, default **off** |
| Rewards to mailbox | `COR3_CHECK_MAIL` source `DRONE_MISSION` | **Partial** | Auto-mail runs on completion, but `droneAutoSendEnabled` is displayed and not consumed |
| Rate-limit/busy retry | v1 20/40/60 s + 3-strike disable | **Partial** | One 60 s retry; no 3-strike policy |
| Pin drone mission timer | `.pin-exp-btn` | **Missing** | No pinning |

## 5. Daily Ops / Daily Rewards / Auto Daily

| Feature | v1 entry points | v2 status | v2 evidence / notes |
|---|---|---|---|
| Daily Ops panel (next task/claimed/streak/difficulty/bonus/refresh/pin) | `#dailyOpsAutomationPanel`, `daily-ops.js` | **Partial** | Claimed/streak/bonus/next task; no difficulty, refresh, or pin |
| Auto Daily Hacking (open/start/solve/close/retry/lock) | `#autoDailyHackToggle`, `daily-hack-solver.js` | **Implemented** | `main-world/daily-solver.ts`, background `runAutoDailyHack` |
| Daily scheduling / next check / retry | `dailyHackNextCheckAt` | **Implemented** | `AutoDailyCard.tsx`, `application/daily-ops/schedule.ts` |
| Daily diagnostics log (copy/clear) | `#dailyHackDiagDetails`, `#copyDailyHackDiagBtn` | **Partial** | Merged debug logs; no daily-specific clear/copy |
| Daily rewards / streak bonus | `dailyRewardsData` | **Implemented** | Mapped + shown |
| Run daily hack once | No v1 UI | **Implemented (v2-only)** | “Run once” |

## 6. Inventory

| Feature | v1 entry points | v2 status | v2 evidence / notes |
|---|---|---|---|
| Inventory view (grouped/rarity/images/tags/quantity) | `#inventoryPanelSection`, `inventory.js` | **Implemented** | `InventoryPage.tsx` |
| Duplicate merging / ×N | `inventory.js` | **Implemented** | `groupItems()` |
| Capacity / total value | `#spaceInfo`, `#totalValue` | **Implemented** | Summary row |
| Text filter | No v1 filter | **Implemented (v2-only)** | Filter input |
| Batch sell (rarity/tag/count/value/confirm) | `#invBatch*`, `inventory-batch.js` | **Implemented with restrictions** | v2 only exposes COMMON/RARE and protects >RARE/craftable |
| Tier/tag safety rules | v1 allowed selected tier | **Partial / safer** | v2 always protects >RARE and craftable single sell |
| Single-item sell | `.sell-btn` | **Implemented with restrictions** | Overlay sell; no second-click confirmation; protection rules |
| Item INFO popup | `.inv-info-btn` | **Missing** | No item-detail modal |
| Smart/Compact warehouse sort | `#invSort*`, `src/content/stash-sort.js` | **Implemented** | `application/inventory/sorter.ts`; two-click confirmation, progress and final summary |
| Sorting-table handling | `stashSorting`, `stashSortProgress` | **Implemented** | Warn/disable + auto-mail pause |
| Stash expansion timer/grace/extend | `#specialistTimerInfo`, `purchaseSpecialist` | **Implemented** | Inventory/Overview expansion panels show remaining time, grace window, tier-gated purchase, manual renew and auto-renew |
| Mailbox auto-collect control | No v1 popup control | **Implemented (v2-only UI)** | `InventoryPage.tsx` switch |
| Last updated | `#inventoryLastUpdated` | **Missing** | No timestamp |

## 7. Loadout

| Feature | v1 entry points | v2 status | v2 evidence / notes |
|---|---|---|---|
| Hardware viewer (CPU/GPU/RAM/PSU specs) | `#loadoutHwContainer`, `loadout.js` | **Implemented** | `LoadoutPage.tsx` |
| Hardware replacement search + equip | `loadout.js` | **Implemented** | Change modal |
| Software list (installed/owned/power/consumption/targets) | `#loadoutSwContainer` | **Implemented** | `LoadoutPage.tsx` |
| Software filters (All/Hack/Decrypt/Search/View/Load + search) | `#loadoutSwSort`, `#loadoutSwSearch` | **Partial** | No View/Load filters |
| Install/uninstall software | `.loadout-sw-install-btn` | **Implemented** | INSTALL/UNINSTALL |
| System overview (supply/demand, bootable) | `#loadoutOverviewContainer` | **Implemented** | System Summary |
| Recommended/weakest loadout | No v1 popup UI | **Implemented (v2-only)** | Apply optimized/weakest |
| Power/target selectors | No v1 popup UI | **Implemented (v2-only)** | Ability/target/power |
| Copy loadout | No v1 UI | **Implemented (v2-only)** | Copy button |
| Loadout error/refresh/last updated | `#loadoutError`, `#refreshLoadoutBtn`, `#loadoutLastUpdated` | **Partial** | Feedback line; no explicit refresh/last-updated |

## 8. Mailbox

| Feature | v1 entry points | v2 status | v2 evidence / notes |
|---|---|---|---|
| Auto-claim expedition/drone mail (serial `claim.all`, retries, `claim.item` fallback, stash-full queue) | `src/content/mail.js` | **Implemented with important difference** | `MailService` + placement fallback. **v2 `claimPending()` claims every pending message, not only `EXPEDITION`/`DRONE_MISSION`** |
| Source tracking | `_sourceById`, `_watched`, `_seenSources` | **Partial** | `ChromeStorageMailSourceTracker` exists and is used by `claimForSource`; auto-collect does not filter sources |
| `claim.all` → `claim.item` fallback | `tryItemFallback`, `planAttachmentPlacements` | **Implemented** | `MailService.tryFallback`, `placement.ts` |
| Stash-full handling | `isCapacityError`, `handleClaimFailure` | **Implemented / improved UI** | Capacity detection + retry alarm + “stash full” status |
| Pause auto-claim while sorting | `stashSorting`, gameplay check | **Implemented** | Background `inventorySorting` check |
| Manual mailbox claim | No v1 UI | **Implemented (v2-only)** | Inventory exposes “Claim mailbox now”; portal calls `claimPendingMail` |
| Mail warning/status | `mailWarning` (not rendered in v1 popup) | **Implemented (v2-only UI)** | Result/error/stash-full line |

## 9. Valuable Seller

| Feature | v1 entry points | v2 status | v2 evidence / notes |
|---|---|---|---|
| Enable/show Valuable Seller UI | `#autoValuableSellerToggle` | **Missing** | Card always visible |
| Search all servers (furthest-first, strongest SEARCH loadout, download) | `#valuableSearchBtn`, `auto-valuable-seller/*` | **Implemented** | `ValuableSellerCard.tsx`, `application/valuable/seller.ts` |
| Download only valuable files/logs | `filterValuableFiles/Logs` | **Implemented** | `domains/valuable/model.ts` |
| Sell to markets (USOL → SOYUZ → D4RK → HOME) | `MARKET_SELL_ORDER` | **Implemented** | `valuableMarkets()` reversed market list |
| Select servers/downloads before selling | `#valuableTabServers`, `#valuableTabDownloads` | **Missing** | Sells all downloaded valuables |
| Server results table | `renderValuableServers` | **Missing** | No table |
| Download results table | `renderValuableDownloads` | **Missing** | No table |
| Maintenance tab + “Force selected” | `#valuableTabMaintenance` | **Missing** | No maintenance/force UI |
| Search/sell start-stop/progress | `#valuableSellerBtn` | **Implemented with difference** | Status/report only, no detailed tables |
| Valuable debug console | `#valuableDebugConsole` | **Partial** | Merged automation debug; no per-feature toggle |

## 10. Specialists, Pinned Timers, Notifications, QoL

| Feature | v1 entry points | v2 status | v2 evidence / notes |
|---|---|---|---|
| Specialist / stash expansion timer (expiry/grace/loss/extend) | `#specialistTimerInfo`, `inventory.js` | **Implemented** | Inventory/Overview expansion panels show remaining time, grace window, tier-gated purchase, manual renew and auto-renew |
| Purchase/extend specialist | `#stashExtendBtn` | **Implemented** | Inventory expansion panel shows active remaining time, tier-gated purchase and grace-only renew |
| Pinned timers panel | `#pinnedTimersSection` | **Missing** | No pin state/component |
| Auto-refresh next to pinned timer | `.pinned-auto-refresh` | **Partial** | Global scheduler; no per-market toggle |
| Move in-game notifications left | `#moveNotificationsToggle` | **Implemented** | `moveNotificationsLeft` setting applied by `src/contexts/content/qol.ts` |
| Disable desktop glitch/wave background | `#disableBackgroundToggle` | **Implemented** | `disableBackground` setting applied by `src/contexts/content/qol.ts` |
| Disable network fog videos | `#disableNetworkFogToggle` | **Implemented** | `disableNetworkFog` setting applied by `src/contexts/content/qol.ts` |
| Info panel visibility toggle | `#marketsPanelToggle` | **Missing** | Per-card open state only |
| Anti-AFK clicker | `ensureAntiAfkEnabled`, `content-early/message-listener.js` | **Implemented** | `antiAfkEnabled` setting; content QoL clicks the desktop every three minutes |
| SAI special-file highlight and value badges | External userscript `highlighter.ts` | **Implemented** | `saiFileHighlightEnabled`; `src/contexts/content/sai-highlighter.ts` uses the original userscript palette (user blue, system red, job yellow, marked valuable teal, price/tags orange, other magenta) and shows credit value, detection rate and tags. Toggle and colour legend: Game → Assist tools |
| Secret Link/Server Finder | `#secretFinderToggle`, `content-early/network-discovery.js` | **Partial** | Manual Discover 4 IPs in Developer page; no auto toggle/log |
| Startup/background market updates | `content-early/initial-fetch.js` | **Implemented** | Snapshot/market sync + Auto Jobs alarms |

## 11. Logging, Debug, DevTools, Standalone Tools

| Feature | v1 entry points | v2 status | v2 evidence / notes |
|---|---|---|---|
| Per-feature debug consoles (Auto Jobs, Valuable) | `#autoJobsDebugConsole`, `#valuableDebugConsole` | **Partial** | Merged `AutomationDebugCard` / `DebugConsole` |
| Error log store (source/message/stack, max 200) | `src/libs/errors.js`, `cor3_errors` | **Implemented** | Structured logger + run log store |
| Page/extension console capture | `src/libs/console-logger.js`, DevTools categories | **Partial** | Merged DevTools logs; no separate categories |
| DevTools WS Inspector (filters/tree/search/pagination/resizable) | `src/html/devtools-panel.html`, `src/devtools-panel/*` | **Partial** | Basic diagnostics/logs/bridge/WS/storage; missing advanced inspector |
| DevTools export JSON/MD | `#btnExportJson`, `#btnExportMd` | **Implemented** | `DevToolsPanel.tsx` exports JSON and Markdown |
| DevTools clear per category | `#btnClear` | **Implemented** | Per-category clear for logs, bridge requests and WS frames |
| DevTools send WS message | `#sendInput`, `#btnSend` | **Implemented** | Frame input + `Send WS` action |
| Offline log viewer | `src/html/devtools-log-viewer.html` | **Implemented** | `src/contexts/devtools/log-viewer.tsx` renders saved logs without a live page |
| IndexedDB retention / 24 h cleanup | `src/libs/ws-messages.js` | **Partial** | In-memory/session logs; no 24 h purge |
| Standalone minigame solvers (ConfigHack/Simple/ICE Wall/Daily) | `src/standalone/*` | **Implemented** | `main-world/minigame-solver.ts`, `ice-wall-solver.ts`, `daily-solver.ts` |
| Solver status lines | `#iceWallSolverStatusLine`, `#simpleDecryptSolverStatusLine` | **Partial** | Switches only |
| WS interceptor | `src/content-early/ws-proxy.js` | **Implemented** | `game-socket-hub.ts`, MAIN-world script |
| Hidden Dev TCs section | `src/popup/dev-tcs.js` (unreachable) | **Missing / non-visible** | No counterpart |
| Developer page diagnostics | v1 console helpers/DevTools | **Implemented (v2-only)** | `DeveloperPage.tsx`, DevTools panel |

## 12. Version, Updates, Settings Persistence

| Feature | v1 entry points | v2 status | v2 evidence / notes |
|---|---|---|---|
| Settings persistence | `chrome.storage.sync` + local data | **Implemented** | `SettingsRepository` + `chrome.storage.local` |
| Settings sync across profiles | `chrome.storage.sync` | **Missing** | local only; export/import is the migration path |
| Settings backup/reset | No v1 UI | **Implemented (v2-only)** | Settings page |
| Extension update check | `#checkUpdateBtn`, `version-info.js` | **Partial** | GitHub `package.json`, extension only |
| Game version tracking (web/system/patch) | `webVersion`, `systemVersion`, `patchVersion` | **Missing** | No keys/UI |
| Bearer token handling | v1 persisted `bearerToken` in local | **Improved / different** | In-memory session; no persistence |
| Cache + real-time updates | v1 storage + WS listeners | **Implemented** | v2 caches + storage/event subscriptions |
| Version/update footer links | `version-info.js`, `fork-config.js` | **Implemented** | Settings footer |

## 13. v2-Only Additions

| Feature | v2 evidence | Notes |
|---|---|---|
| Extension activity/credits panel | `OverviewPage.tsx` | Activity, progress, home credits |
| Overview market summary + next refresh | `OverviewPage.tsx` | Per-market jobs/skipped/failed |
| Network overview / reputation page | `ProgressPage.tsx` | Server/connection counts, four reputations |
| Recommended/weakest loadout + copy | `LoadoutPage.tsx` | v1 only manual equip |
| Settings export/import/reset | `SettingsPage.tsx` | v1 had no backup path |
| Helper Mode consent modal | `SettingsPage.tsx`, `WelcomeApp.tsx` | Typed localized phrase |
| Developer tab | `DeveloperPage.tsx` | Runtime/network/diagnostics/debug |
| DevTools bridge/WS/storage inspection | `ui/devtools/DevToolsPanel.tsx` | New diagnostics surface |
| Related community links | `fork-info.ts` | Game/site/Discord/X/guide |
| Configurable mercenary price/min credits/order/selection | `AutoExpeditionCard.tsx` | v1 fixed policy |
| Configurable drone repair/decision policy | `AutoExpeditionCard.tsx` | v1 fixed thresholds/aggressive |
| Per-job manual selection + cancellation progress | `JobMarketList.tsx`, `AutoJobsCard.tsx` | v1 used market/type checkboxes |
| Auto submit failed/expired jobs | `AutoJobsCard.tsx`, `dismiss.ts` | v1 only manual per-market cleanup |

## 14. Major Parity Gaps and Behavioral Differences

### Missing v1 user features

1. Global Refresh All and most per-section refresh buttons.
2. Theme system (10 themes).
3. Multi-column popup layout for wide detached windows (the pop-out window itself is implemented).
4. Pinned timers and per-market auto-refresh-on-zero.
5. Market items list and item INFO popup.
6. Per-market failed-job cleanup and per-market job-type filters.
7. Valuable Seller server/download selection tables and Maintenance / Force selected.
8. Game version tracking / website-updated notices.
9. Settings sync across Chrome profiles.
10. DevTools advanced tree/search/pagination inspector (export, clear, send-WS and offline viewer are implemented).
11. Per-solver status lines and daily-hack diagnostic copy/clear.
12. Hidden Dev TCs / reachability tool (already unreachable in v1 source).

### Behavioral differences to review

1. **Helper Mode:** both restore previous automation values; v2 requires typed consent and uses a `helperModeSaved` snapshot.
2. **Decision policies:** v1 always aggressive; v2 defaults merc/drone decisions to off.
3. **Mailbox scope:** v1 claims only `EXPEDITION`/`DRONE_MISSION` mail and only when the matching automation is enabled; v2 `claimPending()` claims all pending messages.
4. **Batch selling:** v1 allows COMMON/RARE/SUPERRARE/EPIC; v2 exposes COMMON/RARE and protects >RARE/craftable.
5. **Inventory sorting:** both require confirmation; v2 reports a final summary and pauses mailbox auto-claim.
6. **Mercenary order:** v1 elite→USOL→CORE; v2 default `core, usol, usol-elite`.
7. **Settings storage:** v1 sync; v2 local only.
8. **Drone reward toggle:** `droneAutoSendEnabled` is displayed/persisted but not consumed by `DroneAutoService`.
9. **Drone retries:** v2 has one 60 s retry; v1 had 20/40/60 s and 3-strike disable.
10. **Market labels/credits:** v1 dynamic names and per-market credits; v2 static labels and home credits.
11. **Job ordering:** v2 uses live route length; v1 used a hardcoded furthest-first priority table.

### Uncertain / needs runtime QA

- Whether v2’s “claim all pending mail” is intentional.
- Whether `droneAutoSendEnabled` should gate mailbox claims.
- Whether route-length-based job ordering is an intended replacement for v1’s priority table.
- DevTools/log retention/parity.

## Appendix A — Settings/Storage Keys

**v1 `chrome.storage.sync`:** `selectedTheme`, `uiLang`, `helperMode`, `oldValues`, `pinnedTimers`, `autoRefresh`, `autoJobSolverEnabled`, `autoJobsSelectedTypes`, `autoJobsDebugConsoleEnabled`, `autoFinishAllJobsEnabled`, `autoValuableSellerEnabled`, `valuableDebugConsoleEnabled`, `autoDecryptEnabled`, `autoIceWallEnabled`, `autoSimpleDecryptEnabled`, `autoDailyHackEnabled`, `disableBackground`, `disableNetworkFog`, `moveNotificationsLeft`, `autoUpdateMarkets`, `secretFinderEnabled`, `autoSendMerc`, `autoDrone`, `marketsPanelEnabled`.

**v1 `chrome.storage.local` (main):** market caches (`marketData`, `darkMarketData`, `soyuzMarketData`, `usolMarketData`), provider availability/maintenance keys, `expeditionsData`, `expeditionDecisions`, `archivedExpeditionsData`, mercenary/config caches, `droneData`, `droneMissionData`, `droneArchivedData`, `droneCompleted`, `droneWarning`, `stashData`, `stashSorting`, `stashSortProgress`, `stashSortNotice`, `gameplayData`, `loadoutData`, `loadoutError`, `specialistsData`, `mailData`, `mailWarning`, `autoJobs*`, `valuable*`, `webVersion`, `systemVersion`, `patchVersion`, `serverMaintenanceMap`, `networkMapData`, `automationQueueStatus`, `cor3_errors`, `bearerToken`.

**v2:** all user settings under `v2.settings` in `chrome.storage.local`; data stores include `v2.market.cache`, `v2.network.snapshot`, `v2.job.history`, `v2.mail.sources`, `v2.auto-finish.state`, `v2.auto-jobs.snapshot`, `v2.dailyOpsCache`, `v2.expeditionConfigCache`, `v2.droneDataCache`, `v2.automationState`, `v2.discovery.progress`, `v2.featureAvailability`.

## Appendix B — v1 WS/API Surface

- `network-map`: `get.map`, `set.endpoint`, `maintenance`, `connect.ip`
- `sai`: `get.login.status`, `login.with-access`, `hack.start`, `get.files`, `file.download`, `get.logs`, `log.delete`, `log.download`, `get.transit`, `transit.add`, `transit.remove`, `file.delete`, `file.upload`, `file.search-valuable`, `log.search-valuable`
- `market`: `get.options`, `get.lots`, `get.jobs`, `job.take`, `job.complete`, `job.can-complete`, `get.sellable-items`, `sell.items`
- `stash`: `get.state`, `update.state`, `move.item`, `sell.item`
- `mail`: `get.state`, `update.state`, `claim.all`, `claim.item`
- `expeditions`: `get.mercenaries`, `get.config`, `configure`, `launch`, `open.container`, `insert.archive`, `update`, `get.archived`
- `drone-missions`: `get.options`, `launch`, `resolve.event`, `repair`, `claim`, `update`, `completed`, `get.archived`
- `desktop`: `open.folder`, `update.file`, `open.file`, `decrypt.file`, `get.file.analysis`, `get.options`
- `minigames`: `start.minigame`
- `profile`: `receive.progress`, `receive.credits`
- `specialists`, `loadout`, `gameplay update.state`, `updater get.patches`

---

# Part 2 — v2 Technical Debt Audit

> **Historical audit snapshot (baseline 2026-11-08).** This part records the debt found before the v2 remediation work. It is retained as evidence, not as current status. Parts 3–6 track what was fixed and what is still open; use them for planning.

## Severity model

- **High:** can break releases, security, automation correctness, or core parity.
- **Medium:** architectural drift, real but contained correctness/operability risk.
- **Low:** maintainability, consistency, polish.

## Top 10 priorities

1. **Release pipeline is broken for 2.0** — workflow builds `dist` then zips the ignored/stale v1 `dist`.
2. **Two parallel cross-context protocols** — typed bridge plus ~50 unversioned `V2_*` raw messages; docs claim every message uses the envelope.
3. **Endpoint mutations race outside the queue/lease** — UI polling and market-options paths call `set.endpoint` directly.
4. **Static item catalog is not wired** — runtime builds a “catalog” from owned items only; catalog CLI/artifacts are effectively dead.
5. **Loadout capability cache is time-only (15 s), no inventory invalidation** — exactly the class of bug ADR 11.7 warns about.
6. **Redaction misses camelCase keys and session IDs** — plus `RunLogStore` is unredacted and exposed to DevTools.
7. **Job type is inferred from the display name** — localization/rename silently disables all jobs.
8. **Background is a ~4,575-line composition root with ~98 bridge handlers** — scheduling, routing, business logic, and adapters in one file.
9. **Unversioned persisted stores and no migrations** — caches/automation state silently reset or go stale.
10. **No CI typecheck/test/lint; no integration tests for background/content/UI** — unit tests pass, but critical orchestration is untested.

## High severity

| # | Area | Evidence | Risk | Recommended fix |
|---|---|---|---|---|
| H1 | Build / release | `.github/workflows/release.yml:36-39` runs `npm run build` (→ `build.js` → `dist`), then zips `dist` (v1). `dist` is gitignored. | Tagged releases ship nothing or stale v1 code; 2.0 cannot be released. | Add a v2 release job that zips `dist`; add CI typecheck/test/lint; verify manifest identity/version. |
| H2 | Cross-context architecture | `src/contexts/content/index.ts` implements ~50 raw `V2_*` handlers; `infrastructure/auth/chrome-tabs-message-port.ts` sends raw `chrome.tabs.sendMessage`. `ARCHITECTURE.md` claims all messages use a typed/versioned envelope. | Protocol drift, no request IDs/timeouts/versioning, duplicate maintenance; docs are false. | Move tab commands onto `BridgeClient`/`BridgeServer` (or a typed command contract with version + correlation) and delete the raw channel. |
| H3 | Endpoint races | `contexts/background/index.ts` `fetchMarketOptionsView` and `routeToServer` call `endpointCommands.setEndpoint` before/without `networkOps`/lease. UI polls four markets every 60 s. `RouteExecutor` never checks current endpoint. | Opening Progress can change the endpoint every minute, racing Auto Jobs; no single owner. | Route endpoint mutations through `NetworkOperationQueue` + `EndpointLease`; skip hops already at target; make progress reads cache-first. |
| H4 | Static catalog | `infrastructure/game-ws/loadout-mapper.ts` builds `catalogVersion: 'runtime'`, `gameVersion: 'unknown'` from owned items. Catalog builder/CLI exists; no artifact is committed. The loader now merges the artifact with the runtime catalog (dev.230). | The split is implemented, but without an artifact the catalog still only contains player-owned items, so the optimizer cannot reason about unowned definitions. | Generate and commit a real module-dump artifact; keep the merge behavior (O-014). |
| H5 | Loadout cache correctness | `application/loadout/service.ts`: capability cache key is ability/target/power/fallback with 15 s TTL; runtime cached separately and never invalidated on equip/inventory change. | Stale feasible/infeasible decisions, wrong preflight, historical “0 equipped software” class. | Key by inventory fingerprint + catalog version + policy version; invalidate on loadout/inventory events; explicit hook. |
| H6 | Secrets / logging | `infrastructure/logging/logger.ts` redacts exact `jwt`/`token`/hyphenated keys; `jwtToken`, `accessToken`, `refreshToken`, `sessionId`, `apiKey` pass. `run-log-store.ts` stores raw message/data and is served to DevTools. | Token/session leakage into DevTools/exported diagnostics. | Broaden key matching (camel/snake variants, `session*`, `*api*key*`), redact at ingestion, add tests. |
| H7 | Job schema assumption | `application/auto-job/market-mapper.ts` validates `raw.name` against `JOB_TYPES` and sets `type: raw.name`; ignores `raw.jobType`. | Localization/rename silently marks every job unsupported. | Map from machine `jobType`; keep display names separate; fixtures for localized rows. |
| H8 | Background god module | `contexts/background/index.ts` ~4,575 lines, ~98 handlers plus alarms/routing/business logic. `SidePanelApp.tsx` ~1,860 lines. | High merge/regression risk; hard to test. | Split into context composition + per-automation application services; small handler modules. |
| H9 | Persistence/versioning | Unversioned stores: `daily-ops-cache-store`, `drone-data-cache-store`, `expedition-config-cache-store`, `feature-availability-store`, `automation-state-store`. `versioned-repository` discards incompatible data with no migration. `contracts/storage.ts` makes settings enums depend on `JOB_TYPES`. | Caches/settings silently reset; removing a job type invalidates all settings. | Version every persisted value; idempotent migrations; decouple settings from domain enums. |
| H10 | Untested critical paths | 108 test files vs 440 TypeScript/TSX source files (448 files under `src/`). The dev.230 pass added a decrypt-pipeline integration test, store-migration tests and an architecture-boundary test, but background/content/portal orchestration and UI rendering still lack integration tests. Vitest uses node env; no coverage thresholds/fake timers. | Orchestration/races/migrations regress invisibly; UI mostly untestable. | Integration tests with fake tab transport/clock; migration/redaction tests; jsdom component tests. |

## Medium severity

| # | Area | Evidence | Risk | Recommended fix |
|---|---|---|---|---|
| M1 | UI calls infrastructure/browser APIs | `ui/devtools/DevToolsPanel.tsx` imports `BridgeClient`; uses `indexedDB`/`localStorage`/`chrome.devtools.inspectedWindow.eval`. | DevTools UI untestable; bypasses portal/contracts. | DevTools portal in application; inject from context; move eval to adapter. |
| M2 | Domain logic in UI | `SidePanelApp.tsx` imports jobs/drone/expedition domain code; `AutoExpeditionCard` computes domain state; `LoadoutPage` imports calculator. | Presentation owns rules; duplication; parity drift. | Move calculations into view models; components consume view models/callbacks. |
| M3 | Boundary schemas in application | `application/game/readiness.ts`, `application/network/summary.ts`, `application/drone/map.ts` import Zod. | Zod leaks out of contracts; boundary ownership unclear. | Move schemas to `contracts/`; keep application/domain Zod-free. |
| M4 | Contract layering inversion | `contracts/storage.ts`, `contracts/jobs.ts`, `contracts/catalog.ts`, `contracts/auto-jobs.ts` import domains. | Contracts depend on domain constants/types; cycles and persisted-schema coupling. | Move shared enums/DTO types into contracts/kernel. |
| M5 | Infrastructure imports application behavior | `infrastructure/game-ws/game-socket-hub.ts` imports `isGameReady` from application. | Layering inversion. | Move readiness policy to domain/contracts or type-only import. |
| M6 | Unwired portal API / dead surface | `application/popup/portal.ts`: `jobHistory`, `autoRespondExpeditions`, `autoLaunchExpedition`, `autoSendExpeditions`, `claimExpeditionRewards`, `configureExpedition`, `autoExpeditionRun`, `droneLaunch`, `droneRepair`, `mailView`, `claimMail`, `claimPendingMail`, `purchaseSpecialist` never called by UI. | Either missing UI or dead code. | Verify parity checklist; wire or delete each method/handler. |
| M7 | Unused/dead settings | `mercLocationId`, `mercGoalId` have zero non-schema references; `mailAutoClaimIntervalMinutes` is ignored (hardcoded 45); `droneLocationId`/`droneGoalId` overridden by fixed target config. | Settings that do nothing; migration confusion. | Remove or implement; honor interval argument. |
| M8 | Event subscription does not survive SW restart | `chrome-popup-portal.ts` opens a port once; `SidePanelApp.tsx` subscribes once with no reconnect when MV3 worker suspends. | UI gets no events after restart; status looks frozen; relies on polling. | Reconnect with backoff on disconnect, or durable event log + poll cursor. |
| M9 | In-memory queue/lease on MV3 | `operation-queue.ts` and `endpoint-lease.ts` hold state only in memory; `automation-state-store` lease acquisition is read-modify-write without serialization and treats same owner as reentrant. | Worker suspension drops queued work/lease; duplicate runs possible. | Persist queue/lease or make operations resumable/idempotent; serialize leases; distinct owner IDs. |
| M10 | Redundant/staggered polling | `SidePanelApp.tsx`: 1 s activity/job/expedition-prep, 2 s activity, 5 s auto-finish/valuable/snapshot, 15 s readiness/expeditions/daily, 30 s credits, 60 s market progress; DebugConsole 2 s; DevTools 3 s × 4 requests. | Command storms/rate limits; overlapping intervals. | Visibility-aware scheduler; cache-first polls; pause when hidden. |
| M11 | Permissive boundary schemas | `contracts/market.ts` uses `z.unknown` for options/lots/jobs; mail/expedition/drone/loadout schemas tolerant; `mapMarketView` defaults credits to 0. | Shape changes silently become empty/zero data. | Keep tolerance but add “unrecognized shape” diagnostics/typed errors; validate automation-critical fields. |
| M12 | Home server detection by name | `infrastructure/game-ws/network-map-mapper.ts` matches `serverTypeName === 'Home'` / `serverName === 'Home Server'` and throws if absent. | Localization/rename breaks entire map. | Use stable config/type id or endpoint flag; return `HOME_NOT_FOUND` and degrade. |
| M13 | Loadout fragility | `application/loadout/raw-mapper.ts` throws on unknown hardware category; `contracts/loadout.ts` rejects whole payload if one software spec is malformed. | One bad item disables all loadout/automation. | Map unknown items to unsupported; skip bad records; never invalidate the snapshot. |
| M14 | Non-null assertion in job execution | `application/auto-job/execution-service.ts` uses `job.serverId!` after only checking the file name. | Unexpected throw for upload jobs missing server. | Add explicit `NO_SERVER` guard. |
| M15 | Docs drift | ADR status/progress, `MODULES.md`, `CONTRIBUTING.md`, `SECURITY.md` and the feature inventory drifted from the implementation. | Contributors/agents follow stale guidance. | Refresh the docs and make docs part of DoD. **Addressed on the `v2` branch.** |
| M16 | i18n architecture | `ui/i18n.ts` + `ui/i18n-messages.ts` use exact-English-source dictionary alongside semantic keys; ADR requires key-based catalog. DevTools hardcoded English; some labels hardcoded. | Renames silently fall back to English; no coverage metric. | Consolidate on semantic keys; move DevTools/hardcoded labels; add completeness test. |
| M17 | Release/version debt | `package.json` still needs a manual `cor3Fork.build` bump; update checker now targets the `v2` branch root package; `raw.githubusercontent.com/*` host permission; unused `scripting`/`activeTab` permissions. | Build numbers can drift; broad permissions remain. | Automate build number; derive update URL from release metadata; scope host permission; remove unused permissions. |
| M18 | No architecture enforcement | No CI except release; `.oxlintrc.json` ignores v1 but has no boundary rules; no dependency-cruiser; single tsconfig mixes DOM/chrome/node. | Layering violations recur; domain could import chrome and typecheck. | Add dependency-cruiser/ESLint boundary rules + per-context tsconfigs; run in CI. |

## Low severity

| # | Area | Evidence | Risk | Recommended fix |
|---|---|---|---|---|
| L1 | Duplicate brand types | `kernel/ids.ts` duplicates `domains/network/model.ts`. | Divergence. | Export from kernel. |
| L2 | Duplicate contract/view types | AutoFinish/AutoJobsSnapshot/DailyHackResult/InventorySortResult/JobHistoryEntry/MailClaimResult/Valuable* declared in contracts and `application/popup/portal.ts`. | Wire schema/view drift. | Define once in contracts; derive portal types. |
| L3 | Duplicated adapters | Four copies of `unwrap(response)`; 25 `findCor3Tab()` call sites; 10 `candidate.ok === true` copies. | Inconsistent errors/maintenance. | Extract shared `ChromeTabCommandClient`. |
| L4 | Dead code | `AUTO_FINISH_ALARM` declared/cleared but never created; Phase-1 `game-ws-adapter.ts`; `network/shadow.ts` test-only; unused `isExpiredJobFailure`, `outcomeLabel`. | Confuses agents; bundle bloat. | Delete or wire. |
| L5 | Direct `setTimeout` in application | `execution-service.ts`, `expeditions/service.ts`, `inventory/batch.ts`, `inventory/sorter.ts`, `loadout/service.ts`, `mail/service.ts`. | Tests use real time; violates clock-port direction. | Inject `Clock`/sleep port; use FakeClock. |
| L6 | Legacy build dependency | `build.js` copies `src/libs/notepack.min.js`/`msgpack-codec.js`; hub reads `window.__cor3MsgpackCodec`. | v2 cannot be promoted until moved. | Move codec into v2 or typed adapter. |
| L7 | Window bridge trust | `infrastructure/bridge/window-transport.ts` accepts any same-origin `postMessage` with `target: 'main-world'`; token lives in `GameSocketHub`. | Any page script/XSS can invoke game commands. | Per-page handshake/nonce or content-owned MessageChannel. |
| L8 | Accessibility | Modal listens on `window`, no focus trap/restore/`aria-labelledby`; nav lacks `aria-current`; progress bars lack `role="progressbar"`; two switch implementations. | Keyboard/screen-reader gaps. | Use `<dialog>`/focus trap, ARIA roles, shared ToggleSwitch. |
| L9 | Ignored timeout parameter | `chrome-tab-mail-adapter.ts` accepts `timeoutMs` then `void timeoutMs`; auth retry hardcoded 2 s. | Hung tab messages rely on downstream timeouts. | Implement timeout at tab-port boundary; injectable retry policy. |
| L10 | Ad-hoc default migrations | `settings-repository.ts` special-cases `autoJobsIntervalMinutes === 30`; no migration registry. | Future default changes need one-off code. | Versioned settings migration chain. |
| L11 | Cached market read-modify-write | `market-cache-store.ts`, `mail-source-store.ts` read-modify-write without write queue. | Concurrent updates clobber entries. | Serialize writes per key/repository. |
| L12 | `application/catalog` platform globals | `application/catalog/catalog.ts` uses `crypto.subtle`/`TextEncoder`. | Application depends on platform APIs (CLI only today). | Inject hashing port or move checksum to tool/infrastructure. |

## Testing gaps (updated for dev.230)

- 81 test files / 363 tests. Added a decrypt-pipeline integration test, store-migration tests and an architecture-boundary test. No tests for `contexts/background/index.ts`, `contexts/content/index.ts`, sidepanel/UI roots or `chrome-popup-portal.ts`.
- No integration/e2e against a fake tab/main-world transport; bridge tests are in-process only.
- No coverage thresholds; several tests still use real `Date.now()`/`setTimeout` instead of a fake clock.
- Redaction, i18n completeness and storage-migration tests now exist (H6/M16/H9).
- No release artifact test (would catch a wrong `dist` payload).

## Quick wins

1. Fix `release.yml`: zip `dist`, add typecheck/test/lint before build.
2. Broaden redaction and redact run-log ingestion; add two tests.
3. Remove unused settings/permissions: `mercLocationId`, `mercGoalId`, `mailAutoClaimIntervalMinutes` (or honor it), `scripting`, `activeTab`.
4. Delete dead code: `AUTO_FINISH_ALARM`, Phase-1 adapter, unused expiry/outcome helpers.
5. Fix stale comments and ADR/MODULES status.
6. Guard `job.serverId!` with a typed error.
7. Add a write queue to market/mail-source caches.
8. Make credits/progress market reads cache-first; force only on user action.
9. Add reconnection with backoff for the `v2-events` port.
10. Add `aria-current` and focus return to nav/modal; reuse `ToggleSwitch`.

## What is already healthy

- Domain layer is clean: no `chrome`/`window`/`document`/`fetch`/`WebSocket`/IndexedDB imports; no domain→application/infrastructure imports.
- Application layer does not import concrete infrastructure.
- Bridge envelope is strict/versioned, validates request/response, correlates `replyTo`, and has timeout tests.
- No persisted bearer token found; token stays in memory in the MAIN-world hub.
- Bearer/JWT redaction works for covered patterns.
- No v1 static network path table in v2; routing is graph-derived.
- `tsc --noEmit` passes.

## Suggested sequencing

1. **Week 1:** release fix + CI gates + redaction + dead-code removal.
2. **Week 2:** unify cross-context protocol and endpoint ownership.
3. **Week 3–4:** catalog wiring, loadout cache keys, versioned stores/migrations.
4. **Ongoing:** split background, add integration tests, enforce boundaries in CI.

---

# Part 3 — Remediation Status (2.0.0-salta-dev.217)

This section records what was addressed after the audit. H1 and H8 were completed later on `v2`; H9 was completed in dev.230; H10 is partially addressed.

| Item | Status | Change |
|---|---|---|
| H1 | **Done (v2 branch)** | Release workflow now runs typecheck/lint/test, builds `dist/`, zips `dist/` and uses generated GitHub release notes. |
| H2 | **Done** | Added `contracts/tab.ts` + `contracts/tab-commands.ts`: versioned `v2-tab` request/response envelopes, request IDs, per-command Zod payload schemas, and content-notice schemas. Content/background reject invalid envelopes/payloads; window notifications carry `version: 2`. Legacy raw tab messages are no longer accepted by the content listener. |
| H3 | **Done** | Added `InMemoryEndpointMutex` shared by direct endpoint commands and `RouteExecutor`; route hop setting is serialized, current endpoint is skipped, and all route calls receive `currentEndpoint`. Progress market data is cache-first and no longer force-refreshes four markets every 60 s. |
| H4 | **Partial** | Added optional static catalog loading (`item-catalog.json`) with validation and build copy support; runtime catalog remains the fallback until the artifact is generated and committed. |
| H5 | **Done** | Capability cache is keyed by a runtime fingerprint (catalog IDs + inventory + equipped IDs); `invalidate()` is called after apply and manual equip/unequip. |
| H6 | **Done** | Redaction now covers camelCase/snake-case token/session/API keys; `RunLogStore` redacts at ingestion; regression tests added. |
| H7 | **Done** | Job type resolves from the machine `jobType` (including enum spellings) before using the display name; localized fixtures added. |
| H8 | **Done (v2 branch)** | Background split into a 54-line composition root, 17 handler modules and port-driven automation coordinators; side panel split into hooks/view models. See the H8 section below. |
| H10 | Deferred | Integration/background/UI test coverage is still the next major quality task. |

---

# Part 4 — Medium-Risk Remediation (2.0.0-salta-dev.220)

M7 (intentional reserved settings), M17 and M18 (release/CI design) were excluded by request. M15 was completed later on the `v2` branch.

| Item | Status | Change |
|---|---|---|
| M1 | **Done** | Added `application/devtools/portal.ts` + `ChromeDevToolsPortal`. DevTools UI no longer imports `BridgeClient`, `chrome.*`, `indexedDB` or `localStorage`; storage inspection/export/download live in the infrastructure adapter. |
| M2 | **Done** | Moved loadout consumption parsing to `application/loadout/consumption.ts`, expedition/drone card state to `application/expeditions/view.ts`, and presentation constants to `application/popup/catalog.ts`. UI no longer imports domain functions for these calculations. |
| M3 | **Done** | Moved game readiness, network summary and drone event schemas into `contracts/`; `application/` has no Zod imports. |
| M4 | **Done** | Moved shared `JOB_TYPES` to `kernel/job-types.ts`; moved `JobOffer`/`JobCondition` into `contracts/jobs.ts`; contracts no longer import domain modules. |
| M5 | **Done** | `isGameReady`/`GameReadiness` live in `contracts/game-readiness.ts`; game socket infrastructure imports contracts instead of application policy. |
| M6 | **Done** | Wired `jobHistory` into Progress, wired `claimPendingMail` into Inventory as “Claim mailbox now”, removed unused expedition/drone/mail/daily portal methods, and removed the now-unused portal plumbing. |
| M8 | **Done** | `subscribeEvents()` reconnects the `v2-events` port with capped exponential backoff and cleans listeners on unsubscribe. |
| M9 | **Done** | `AutomationStateStore` now serializes all writes/lease operations with a write queue; each automation run uses a unique owner ID, so the same “background” string can no longer re-enter a lease. Queue persistence remains a separate runtime-state concern; persisted stores now have schema versions and migrations. |
| M10 | **Done** | Added `devtools.snapshot` (one background call for diagnostics + logs + bridge), DevTools polling reduced to 5 s and pauses when hidden; SidePanel polling is visibility-aware and credits refresh moved from 30 s to 60 s. |
| M11 | **Done** | Tightened market snapshot shape and reject payloads without a market identifier; mail already has shape diagnostics. |
| M12 | **Done** | Home detection is case-insensitive and no longer relies on the localized “Home Server” name; missing home raises a coded `HOME_NOT_FOUND` error. |
| M13 | **Done** | Unknown hardware categories are skipped instead of throwing; malformed software specs/items are filtered rather than invalidating the whole loadout. |
| M14 | **Done** | Upload jobs without a target server return `NO_SERVER` instead of using `serverId!`. |
| M16 | **Done** | Added an i18n completeness test that fails if any literal `tr()`/`tt()` source is missing a Chinese entry; DevTools panel and offline viewer now load the saved language and use the translation catalog. |
| M15 | **Done (v2 branch)** | Refreshed the ADR status/progress, module map, contributor/security docs, README and feature inventory; removed stale transitional path references and documented the audit as a historical snapshot. |

---

# Part 5 — Low-Risk Remediation (2.0.0-salta-dev.221)

L6 (legacy codec dependency) and L8 (accessibility) were excluded by request.

| Item | Status | Change |
|---|---|---|
| L1 | **Done** | `domains/network/model.ts` now imports and re-exports `ServerId`/`EdgeId` from `kernel/ids.ts`; duplicate brands removed. |
| L2 | **Done** | Auto Finish and Auto Jobs view types now come from `contracts/auto-finish.ts` / `contracts/auto-jobs.ts`; portal re-exports them instead of redeclaring. Other listed view types had no canonical contract duplicate. |
| L3 | **Done** | Added `infrastructure/browser/tab-response.ts` and migrated the largest duplicated `unwrap` implementations (inventory, loadout, job action, server access, valuable). All adapters use the shared `findCor3Tab()` port. Small remaining candidate checks are mechanical, not separate transports. |
| L4 | **Done** | Removed unused `AUTO_FINISH_ALARM`, `game-ws-adapter`, network `shadow`, `isExpiredJobFailure`, and `outcomeLabel`. |
| L5 | **Done** | Added `kernel/sleep.ts`; application services now inject/default to the kernel sleep instead of declaring local `setTimeout` helpers. |
| L7 | **Done (residual risk documented)** | Content generates a per-page capability token; main-world only accepts bridge envelopes after `V2_BRIDGE_HELLO` and validates the token on requests/responses. A malicious same-origin script can observe page-world messages, so this raises the bar but does not replace a privileged execution world. |
| L9 | **Done** | Mail tab commands now enforce their timeout with `Promise.race`; auth retry delay is constructor-injectable instead of hardcoded 2000 ms. |
| L10 | **Done** | Settings defaults now flow through an idempotent `SETTINGS_MIGRATIONS` chain instead of a single ad-hoc interval special case. |
| L11 | **Done** | `MarketCacheStore` and `ChromeStorageMailSourceTracker` serialize writes with per-instance queues. |
| L12 | **Done** | `catalogChecksum`/`buildCatalogManifest` moved to `tools/catalog/manifest.ts`; application catalog code has no `crypto.subtle`/`TextEncoder` dependency. |

---

# H8 — Background Decomposition (Implemented, 2.0.0-salta-dev.222)

Design and implementation record:

`docs/architecture/cor3-helper-2.0-h8-background-decomposition-design.md`

| Area | Before | After |
|---|---|---|
| `contexts/background/index.ts` | 4,666 lines | 54-line composition root |
| Bridge registrations | 103 in one file | 103 across 17 handler modules |
| Largest background source file | 4,666 lines | 398 lines |
| `ui/app/SidePanelApp.tsx` | 1,916 lines | 271 lines |
| Automation state | module-level `let`/`Map`/`Set` | owned by coordinators |

Changes:

- Handlers split by domain (`handlers/system`, `settings`, `network`, `jobs`, `inventory`, `valuable`, …).
- Automation engines and mutable state moved to `contexts/background/automation/`; they are chrome-free and receive ports (`SchedulerPort`, `EventPublisher`, `SettingsPort`, `Clock`, stores, services).
- Alarm ids/routes are declarative; the Helper Mode clear list is derived from the route table.
- Startup restore, Helper Mode application and scheduler start live in `bootstrap.ts`.
- Bridge contract snapshot test keeps all 103 types.
- Side panel split into 18 hooks, pure view models and 6 page panels; all polling goes through a visibility-aware `usePolling`.

Intentional normalization: Helper Mode now never re-creates automation alarms at startup. Residual risk: live-game smoke for Auto Finish/Auto Expedition/Auto Jobs/Helper Mode and component-level UI rendering tests (H10).

---

# Part 6 — Automation & Loadout Correctness (2.0.0-salta-dev.223–229)

This section records runtime fixes made after the audit/H8 work. They are behavior changes, not only refactors.

## Helper Mode and Auto Jobs gating

- Helper Mode defaults to `true` on fresh installs; existing profiles keep their stored value.
- Auto Jobs `ensureInfo`, `runCycle` and `scheduleNextRefresh` treat Helper Mode or a disabled switch as “clear the alarm, do not fetch”.
- Auto Refresh only runs when at least one automation is enabled; stale alarms are guarded at runtime.
- A fresh install or a disabled Auto Jobs switch therefore produces no market/network automation activity.

## Job execution and outcome classification

- Completion retries refresh the job row and wait before retrying instead of reusing a stale row.
- `market-not-reachable` and condition lag are retryable, not terminal failures.
- Auto-dismiss skips jobs the extension marked `skipped` (capability/selection); those remain manually completable.
- Upload jobs without a target server return `NO_SERVER` instead of throwing.

## Loadout and auto-decryption

The Loadout page and automatic File Decryption now share one path:

```text
current owned hardware/software
  -> optimizeLoadout({ ability, target, requiredPower, strategy })
  -> LoadoutService.ensure()
  -> apply (adaptive hardware order) + verify
```

| Change | Effect |
|---|---|
| `strategy: 'best'` keeps current sufficient hardware, otherwise uses the strongest bootable owned PSU | Removes unnecessary swaps for jobs while still selecting max power/PSU when a new loadout is required. |
| Adaptive hardware order (`hardwareOrder`) | Installs the PSU first only when it can power the currently installed CPU/GPU; otherwise replaces the lower-draw component first. |
| File Decryption takes the job first, then applies the decrypt plan after routing/access | Accepts jobs even when a loadout swap fails, avoids a duplicate DECRYPT→HACK→DECRYPT swap, and keeps failed decrypt jobs retryable. |
| Known decrypt targets use exact-target planning | No unrelated DECRYPT fallback; an `.xvct` file only matches software that lists `.xvct`. |
| Failures propagate by kind | `NO_PLAN`/`INFEASIBLE` → `DECRYPT_POWER_INSUFFICIENT` (skipped); `APPLY_FAILED`/`VERIFY_FAILED` → `ACTION_FAILED` (retry). |
| Preflight blocks only definitive capability gaps | A job is refused before `take` only when no owned DECRYPT/HACK software or hardware exists. Hardware/power transitions and loadout application are attempted after the job is taken and remain retryable. |
| Diagnostics (`Loadout plan selected`, `Loadout step failed`) | Logs the chosen software/hardware and the exact failing equip step. |

Residual risk: these changes have unit coverage but still need a live-game smoke run with `.xvct` and mixed file-type job sets.

## Recent jobs placement

- “Recent jobs” is rendered on the Overview page directly below “Extension Status”; it was removed from Progress.
- History loads for overview/progress and refreshes on `auto.jobs.done` and manual queue completion.

## Resolved in dev.230

| Item | Change |
|---|---|
| H9 | The six remaining unversioned stores (daily ops, drone data, expedition config, feature availability, automation state, discovery progress) now use `VersionedRepository` with schema versions and idempotent migrations; storage-migration tests added. |
| M18 | Added `.github/workflows/ci.yml` (push/PR typecheck, lint, test, build, identity check) and an architecture-boundary test covering domain/application/UI imports, browser globals, runtime Zod imports and the vendored-JS exception. |
| O-015 | PSU ranking now lives in `MaxPowerPsuPolicy`/`MinPowerPsuPolicy`; optimizer post-processing and the weakest strategy use the policy, and the `canSatisfy` cache key includes strategy, policy id and policy version. |
| M17 (partial) | Added `npm run bump:build`, a `COR3_BUILD` override in `build.js`, removed unused `scripting`/`activeTab` permissions, and scoped the GitHub host permission to `SaltApocalypse/cor3-helper`. |
| H4 (partial) | The static catalog now merges with the runtime catalog (runtime definitions win by id) instead of replacing it. |
| — | `*.log` and `dist-tools/` are ignored by git. |

## Resolved in dev.231

| Item | Change |
|---|---|
| M17 | Simplified tag-driven release pipeline: `version` + `releaseLabel` determine the tag, workflow builds `COR3 Helper v<version>-salta.zip`, and auto-publishes a GitHub Release. Node is unified on 24. |
| O-013 | The tag is now the release version; `cor3Fork.build` remains dev-only. A tag that does not match the committed version fails before building. |

## Open issues after dev.231

| ID | Severity | Issue | Next step |
|---|---|---|---|
| H4 | High (residual) | `catalog/item-catalog.json` still needs a real max-account module dump; nothing is committed yet. | Generate it with `npm run catalog -- build ...` (see `catalog/README.md`). |
| H10 | Medium (improved) | The decrypt pipeline, store migrations and architecture boundaries now have tests, but background/content/portal orchestration and UI rendering still do not. | Add fake-tab integration and jsdom component tests; add a coverage gate. |
| M7 | Medium | Unused/reserved settings remain: `mercLocationId`, `mercGoalId`, hardcoded 45-minute mail interval, and `droneAutoSendEnabled` is displayed but not consumed. | Remove or implement each setting. |
| O-016 | Medium | Settings sync is still a proposal; the current 2.0 build is local-only. | Decide whether to implement the settings-only sync design. |
| — | Verification | Latest loadout/auto-decrypt changes are unit/integration-tested but not live-game tested. | Run `.xvct` + mixed file-type jobs, Helper Mode and disabled Auto Jobs. |

## Verification

- `npm run typecheck` — pass
- `npm run lint` — pass
- `npm test` — 142 files / 1202 tests pass
- `npm run build` — pass, `2.0.18-salta.355`

---

# Part 7 — Hardening Pass (2.0.0-salta-dev.230)

This pass closed the non-runtime items from the Part 6 review.

## Catalog merge

- Added `mergeCatalogs(runtime, staticCatalog)` in `application/catalog/catalog.ts`.
- Runtime definitions win on id conflicts; static-only items are added.
- `chrome-tab-loadout-adapter` now merges instead of replacing the runtime catalog.
- Added `catalog/README.md` with the generation/validation workflow. The actual artifact still requires a real max-account module dump, so it is not committed.

## PSU policy and cache correctness

- Added `MinPowerPsuPolicy`; `best` and `weakest` now both select the PSU through `PsuSelectionPolicy`.
- Removed the direct `psuPower` prefilter and the `maximizePsu`/`minimizePsu` helpers from the optimizer.
- `LoadoutService.canSatisfy` cache keys include strategy, policy id and policy version.

## Persistence migrations

- `VersionedRepository` now parses the envelope separately from the payload and supports `migrate(data, fromVersion)` for legacy unversioned values and older envelope versions.
- Converted the six remaining unversioned stores and added `storage-migrations.test.ts`.

## Tests and CI

- Added `decrypt-pipeline.integration.test.ts`: a real `LoadoutService` takes the job first, applies the exact `.xvct` plan, and completes; a missing module keeps the taken job and returns `DECRYPT_POWER_INSUFFICIENT`.
- Added `architecture-boundaries.test.ts`.
- Added `.github/workflows/ci.yml` for push/PR verification.
- Test suite: 80 files / 348 tests.

## Build and permissions

- Added `npm run bump:build` (`src/tools/release/bump.ts`).
- `build.js` accepts `COR3_BUILD` for CI/release overrides.
- Removed unused `scripting` and `activeTab` permissions.
- Restricted the GitHub host permission to `https://raw.githubusercontent.com/SaltApocalypse/cor3-helper/*`.

## Remaining

- Generate and commit `catalog/item-catalog.json` from real game data.
- Extend H10 coverage to background/content/portal orchestration and UI rendering.
- Decide the release `COR3_BUILD` policy.
- M7 unused settings and O-016 settings sync remain open.

---

# Part 8 — Simplified Release Pipeline (2.0.0-salta-dev.231)

Releases are tag-driven and use the committed version, not a CI-derived build number.

## Flow

```text
package.json version = 2.1.0
cor3Fork.releaseLabel = salta
        |
        v
git tag v2.1.0-salta
git push origin v2.1.0-salta
        |
        v
release.yml
  - verify tag == version + releaseLabel
  - typecheck / lint / test
  - build with COR3_CHANNEL=release
  - verify manifest name/version
  - zip dist as "COR3 Helper v2.1.0-salta.zip"
  - create GitHub Release automatically
```

## Build profiles

| Channel | Trigger | manifest name | version_name |
|---|---|---|---|
| local | local build | `COR3 Helper 2.0` | `<version>-salta.<build>` |
| release | `v2.*-salta` tag | `COR3 Helper 2.0` | `<version>-salta` |

## Decisions and trade-offs

- Local and release builds share the same extension key/ID and `COR3 Helper 2.0` identity. Migration from v1 remains O-002.
- A release tag publishes automatically. There is no draft or approval step.
- There is no checksum or artifact attestation. These can be added without changing the version model.
- `cor3Fork.build` is the local build counter. Release versioning uses `package.json.version` + `releaseLabel`.
- The update checker reads `version + releaseLabel` and never advertises a local build.

## Verification

- `COR3_VERSION_NAME=2.0.0-salta npm run build` produces `COR3 Helper 2.0` / `2.0.0-salta`.
- Local build produces `COR3 Helper 2.0` / `2.0.0-salta.<build>`.
- Tag/version mismatch is rejected by the workflow before build.

---

# Part 9 — UI Polish & Specialist Diagnostics (2.0.0-salta-dev.232–236)

## UI changes

- **Recent jobs:** the Overview history list is now a fixed-height scroll area (`v2-job-history-list`) with the same thin scrollbar style as the warehouse rows.
- **Market jobs panel:** hidden on the Overview while Auto Jobs is disabled, because no market-task sync runs and the panel would otherwise stay on “Waiting...” forever.
- **Auto Daily Actions:** renamed from “Auto Daily” and the schedule reason is localized (`next-task` → “Next task” / “下一任务”); unknown reasons still fall back to the raw value.
- **Auto Jobs:** tightened vertical spacing and added a dedicated action row so the refresh icon and manual start button share the same baseline.
- **Auto Expedition:** added top spacing between the tab buttons and the card header border.
- **Selects:** compact global sizing (`min-height`, padding, font size) for selects that sit next to labels.
- **Settings:** “Check for updates” now uses an inline link-style button that matches the adjacent project links.
- **Warehouse expansion cards:** level is the primary label, capacity is the secondary explanation, status tags are localized, and purchase/extend buttons use `购买 · N CR` / `续费 · N CR` at the bottom-right of a two-row card. Both paid actions require a second click (`确认购买` / `确认续费`) with the shared warning style.

## Specialist / warehouse expansion diagnostics

The “仓库扩容服务不可用” message could appear for three different reasons:

1. the game explicitly locked the specialist room;
2. the `get.state` request failed or timed out;
3. a successful payload contained `null` optional fields and failed the strict schema.

Fixes:

- The specialist contract now accepts `null` for optional fields and normalizes numeric timestamps.
- `mapSpecialistState` tolerates null entries and returns an empty `available: true` state for `specialists: null`.
- A specialist room push without an echoed action now resolves the pending `get.state` request.
- The background handler logs only the top-level payload keys when mapping fails.
- The Inventory UI now shows the actual error with a Retry action instead of claiming the service is unavailable. Only an explicit lock still renders “Warehouse expansion service is not available.”

## Verification

- typecheck / lint pass
- 80 test files / 355 tests
- build `2.0.6-salta.297`

---

# Part 10 — Direct-First Network Routing (2.0.0-salta-dev.236)

## Problem

Market refresh used `RouteExecutor` directly. The executor always walked intermediate nodes and called `ensureAccess`, which could trigger a HACK loadout before the market server was ever tried directly. A USOL refresh through URM7-M therefore failed with `LOADOUT_NO_PLAN_NO_SOFTWARE` even though the market endpoint might be directly reachable.

## Changes

- `RouteExecutor` now tries `set.endpoint(target)` before path planning. Direct success does not touch intermediates or the loadout.
- Direct routing also works when the target is missing from a stale network snapshot.
- If direct routing fails, route attempts start from the current endpoint and then fall back to home. A failed attempt records the last reached node and tries alternatives from there.
- `NetworkGraph.findRouteFrom` / `findRoutesFrom` plan from an explicit start node.
- `ChromeTabServerAccessAdapter` tries `hack.start` with the current loadout first and only equips a HACK plan after `sai-no-hack-software` / `sai-hack-impossible`.
- Market sync results/logs expose `direct` and `directError`; route failures include the direct failure reason plus per-route details.
- `JobRouting.setEndpointIfNeeded` passes `skipDirect` because it already tried the direct endpoint, avoiding duplicate commands.

## Verification

- New tests cover direct target success, snapshot-missing direct success, alternative route fallback, explicit-start graph routes, lazy HACK loadout, and loadout-swap retry.
- typecheck / lint pass
- 81 test files / 363 tests
- build `2.0.0-salta.238`

---

# Part 11 — Auto Jobs Report Polish (2.0.0-salta.237)

- Market sync failures now persist a short `errorCode` (`ROUTE_FAILED`, `MARKET_FETCH_FAILED`, `SNAPSHOT_FAILED`) instead of exposing the full route/debug message in the Status and report panel.
- The detailed failure message (direct endpoint error, route attempts, per-server access failures) remains in the automation log.
- The report panel renders localized summaries: route failed, market data fetch failed, network snapshot failed, or generic data fetch failed.
- Added translations for “No game WebSocket is available”, “All route attempts failed”, the report summaries, and the short Auto Jobs snapshot/status failures.
- `jobStatusTone` now handles both English and Chinese status text: ready/synced is green, syncing/waiting/running is amber, and failure/unavailable/timeout is red.
- Tests cover the new report codes and translated status tones.

---

# Part 12 — Overview Extension Status Aggregation (2.0.0-salta.238)

- The Overview extension status card now combines the live activity indicator with a health badge and an expandable details section.
- Collapsed by default: only the overall extension status and the current activity/progress are visible; the details section is behind an explicit toggle.
- Expanded details include session/auth, game readiness, network endpoint/server count/snapshot age, operation queue, Helper Mode, Auto Jobs next/last refresh, per-automation chips, and a simplified recent-error summary.
- `overview.state` now returns `helperMode`, `networkAgeMs`, an `autoJobs` summary, and per-automation `lastAt`.
- `useGameStatus` polls `overview.state` on Overview (10s) and exposes it to the status card; the separate `activity.state` poll remains at 3s for live progress.
- The card uses green/amber/red/gray tones for healthy, attention, error and idle states. Detailed route/loadout/socket errors remain in the automation logs; the card only shows a short error category.
- Added view-model tests for health precedence, recent-error detection, queue/snapshot warnings, and automation tone mapping.
- The initial details grid used two columns for short rows, with `Game data`, `Network` and `Auto Jobs` spanning the full row; Part 14 switches the whole grid to one column.

---

# Part 13 — Stale Automation Error Acknowledgement (2.0.0-salta.239)

- Extension Status polls `overview.state` every 10 seconds and refreshes immediately when the Overview page becomes active, so it does update after returning from another page.
- The Auto Drone row previously used `lastRun().message` as `lastError` for every status, including normal/blocked messages. It now reports an error only when the last run status is `error`.
- Auto Drone and Auto Expedition record the last successful view refresh. If the error predates that view, `overview.state` suppresses it; a new error after the view is shown again.
- This prevents a resolved drone/expedition connection from leaving a permanent red error in Extension Status.

---

# Part 14 — Single-column Status Details and Detached Workspace Window (2.0.1-salta.242)

- The Extension Status expanded details now use a single-column grid; every row spans the card width and long values wrap instead of sharing a two-column row.
- `PopupPortal.openWindow()` opens `sidepanel.html?mode=window` as a 430×800 Chrome popup. It focuses an existing popup instead of creating duplicates and ignores the same document in normal browser tabs.
- The detached window runs the same `SidePanelApp`; `?mode=window` adds a centered max-width shell. No new manifest permission or entry point is required.
- `openSidePanel()` now reuses `openWindow()` when the SidePanel API is unavailable.
- Entry points: the Welcome popup button and the side-panel header pop-out action.
- Added portal tests for window creation, singleton focus, normal-tab filtering, failure handling and side-panel fallback.

---

# Part 15 — SAI Special-File Highlight and Value Badges (2.0.1-salta.243)

- The MAIN-world socket hub now caches `sai:get.files` entries, applies `sai:file.delete` / `sai:file.upload` / `sai:file.search-valuable` updates, and forwards the normalized list to the content script (`V2_SAI_FILES`).
- `game.saiFiles` exposes the cached list so a content script that starts after the SAI window opened can paint immediately.
- `src/contexts/content/sai-highlighter.ts` maps the cached entries to the `SaiFiles` rows and reproduces the original userscript palette: user blue, system red, job yellow, game-marked valuable teal, credit-value/tag files orange, and other special sources magenta. Source colours keep the same precedence as the original script.
- Value badges show `CR <basePrice>`, `<detectRate>% det`, and a compact `i` tooltip for tags. The overlay is class-based and re-applied by a MutationObserver, so it does not rewrite the game rows.
- The overlay is opt-in through `saiFileHighlightEnabled` (default `false`) and can be toggled from the new Game → Assist tools panel without reloading the page; an inline info button next to the title explains the full colour legend.
- Raw socket payloads are validated and normalized at the main-world boundary; the content script validates the cross-context message again.
- Added contract and domain tests for normalization, tag parsing, value detection and highlight precedence.

---

# Part 16 — Auto Jobs Cycle Failure and Manual Market Refresh (2.0.1-salta.245)

- A failed Auto Jobs market sync exposed `errorCode` on `JobMarketSyncEntry`. `autoFinishMarketBase` copied that field into `AutoFinishMarketResult`, whose schema does not allow it. The persisted/returned `last.markets` payload then failed Zod validation (`unrecognized_keys: errorCode`), aborting the Auto Jobs cycle and leaving the panel without a completion refresh.
- `autoFinishMarketBase` now strips `errorCode` (and still strips the fields that Auto Finish recalculates). The Auto Jobs short error code remains available in the Auto Jobs report.
- The MAIN-world socket hub now parses outgoing `market:get.options` / `get.lots` / `get.jobs` frames. This lets responses from a manual in-game market refresh update the market cache and publish `V2_MARKET_CACHE_UPDATED`, which the background applies to the Auto Jobs snapshot.
- The side-panel `jobAllMarketsSchema` / `autoJobsSnapshotSchema` now accept and preserve `errorCode` for failed markets, so `job.syncAllMarkets` and `auto-jobs.snapshot` no longer reject a payload just because one market failed.
- Added regression tests for the Auto Finish market/state schemas, failed-market Auto Jobs snapshots and outgoing market frame parsing.

---

# Part 17 — Job-level Auto Finish Completion Tracking (2.0.1-salta.246)

- The log showed market refreshes completing with `skipped: 0`; the skipped rows came from Auto Finish selection, not the market mapper.
- `completedResets` was market-level. Once a market was considered complete, every job currently listed in that market was skipped as `ALREADY_COMPLETED`, even when the market later produced new jobs under the same reset. A zero-job market was also marked complete immediately.
- Auto Finish state now persists `completedJobs` (`jobId -> resetAt`). Selection and reporting skip only a job that was actually completed for the current reset. New job IDs in the same market/reset remain runnable.
- Auto Jobs reset scheduling now checks the current job IDs against `completedJobs` and does not treat an empty market as complete. This keeps the interval refresh alive so newly generated work can be discovered.
- The report marks `ALREADY_COMPLETED` only after checking real outcomes, so a force-run failure cannot be mislabelled as a completed job.
- A `jobResult.error` guard prevents `Cannot read properties of undefined (reading 'code')` from aborting an Auto Finish run.
- Added tests for job-level completion, zero-job markets, reset scheduling and Auto Finish state persistence.

---

# Part 18 — Auto Drone Startup Status Noise (2.0.1-salta.247)

- A fresh worker can run Auto Drone before the game socket or drone data is available. `DroneAutoService.runOnce()` returns an error for that transient race, and the Overview used to paint the Auto Drone automation red until the user opened the drone panel.
- Transient socket/bridge/timeout/route failures are now recorded as `waiting` instead of `error`; real drone failures still use `error`. The automation stays visible but no longer raises the red overview state.
- Transient failures schedule the existing Auto Drone retry alarm (60 s) so the first successful game-data read launches normally. Real failures wait for the regular interval.
- `restore()` marks the restored last-run timestamp as already viewed, so an error from a previous worker session does not flash on startup. A new error after a manual drone view still appears.
- `markViewSeen()` now never moves the view timestamp behind the last run timestamp.
- Added tests for transient classification, restored view state, startup waiting status and real-error visibility.

---

# Part 19 — Auto Daily "Already Claimed" Status (2.0.1-salta.248)

- After a successful Auto Daily run, the next check can see `hasClaimedToday: true` and records `solved: false` with `puzzle: "claimed"`. The Overview treated every `solved: false` last run as an error, so the normal post-completion state appeared as `Data fetch failed`.
- `isAutoDailyWaiting()` now recognizes the claimed/waiting state (and the equivalent "already completed" messages) and the Overview excludes it from the red automation error.
- If the solve response is not marked solved but the post-run daily state already reports `hasClaimedToday`, the coordinator normalizes the last run to the claimed/waiting state instead of leaving a false failure.
- Real solve/fetch failures still produce an error.
- Added tests for claimed-state detection while keeping real failures visible.

---

# Part 20 — Build-aware Footer and Update-check Fallbacks (2.0.1-salta.250)

- `build.js` now injects `__COR3_BUILD_NUMBER__` into the bundles while leaving the release tag and manifest `version_name` unchanged (`2.0.1-salta`). The Settings footer appends the build counter (`2.0.1-salta.250`) without changing release identity.
- The update checker now tries three endpoints concurrently (raw GitHub, jsDelivr, GitHub raw) with a 6-second abort timeout per endpoint. This prevents one blocked CDN from producing a permanent “Could not check for updates”.
- `manifest.json` permits the jsDelivr and GitHub raw hosts used by the fallbacks.
- The side-panel bridge timeout for `system.updateCheck` is raised to 20 seconds, and the inline failure message exposes the underlying error in its tooltip.
- Added a fallback test for the update checker.

---

# Part 21 — Automation Startup, Market Retry and File Selection Fixes (2.0.2-salta.252)

- Auto Drone and Auto Daily now expose a waiting/loading state when game data is not ready. The Overview shows `Loading...` instead of a red `Data fetch failed`; real failures remain errors.
- Auto Drone records `NO_COR3_TAB` and socket/bridge startup failures as `waiting` and retries them. `restore()` marks the restored last run as already viewed so stale session errors do not flash on startup.
- Drone event resolution now sends the event `missionId` (with active-mission fallback), fixing the game-side `missionId must be a UUID` error.
- Market sync retries transient `market-not-reachable`/timeout/socket responses before reporting `MARKET_FETCH_FAILED`.
- Job file references now include nested `condition.details.files`; downloaded-file selection prefers the referenced file or the expected extension and refuses to reuse an unrelated `.bin`/`.12vvsh` file.
- Decrypt loadout analysis is re-read with a short settle window after equipping, so a successful plan is not immediately reported as insufficient power.
- HACK retries now recognize `GAME_HACK_FAILED` messages containing `sai-no-hack-software`/`sai-hack-impossible` and apply the HACK loadout.
- Auto Finish error handling is defensive around missing error details; logs now distinguish `no jobs to run` from selections that skipped jobs.
- The expedition active card and stage stats wrap long location text and are clamped to the panel width.

---

# Part 22 — Longer Market Receive Window and v1-style Update Check (2.0.2-salta.253)

- Market `get.options` / `get.lots` / `get.jobs` requests now allow 35 seconds instead of 15/18 seconds; pending market actions expire after 45 seconds. This covers unstable servers that respond slowly under load.
- Market sync still retries transient `market-not-reachable`, timeout, socket and rate-limit responses before reporting `MARKET_FETCH_FAILED`.
- Update checks now query the GitHub Releases API first, then package metadata from `v2`, `main`, jsDelivr and GitHub raw. Request aborts are disabled by default to match v1; the bridge wait is 120 seconds.
- `ChromePopupPortal.updateCheck()` performs the v1-style direct fetch from the popup/side panel before falling back to the background bridge.
- `api.github.com` is included in host permissions.
- Update failures show a direct link to the Releases page so users can check manually when the network blocks all update endpoints.

---

# Part 23 — Decrypt Loadout Hardware Swap Order (2.0.2-salta.255)

- A decrypt plan could select a valid final CPU/GPU/PSU combination but fail on `equip-cpu` with `not-enough-resources` because the intermediate hardware swap exceeded the currently installed PSU.
- `hardwareOrder()` now simulates both CPU-first and GPU-first intermediate draws against the PSU that will be active at that point and picks an order that stays bootable. A target PSU that can power the current pair is installed first; the CPU/GPU order is then evaluated against that target PSU rather than only the final pair.
- All equipped software is now unequipped before hardware swaps, then the target software is equipped after. Keeping active software during a CPU/GPU swap can make the game reject an otherwise valid plan.
- Loadout traces now include the current CPU/GPU/RAM/PSU/software alongside the selected plan, so future `not-enough-resources` reports can distinguish a bad plan from a bad swap order.


---

# Part 24 — Take Decrypt Jobs Before Loadout and Drone Policy Cleanup (2.0.2-salta.257)

- File Decryption now takes the job before applying the decrypt loadout, matching v1. Previously a loadout failure (`equip-cpu: not-enough-resources`) aborted execution before `job.take`, so every decrypt job stayed unaccepted and was reported as retrying.
- The loadout is still applied before routing to the target server. If it fails, the job remains in the taken/retryable state and can be retried instead of disappearing from the run.
- The integration test now asserts take-before-loadout, and the execution test asserts that a loadout failure keeps the taken job.
- The drone in-mission decision dropdown no longer offers `Veterans first (highest risk)`: drone events do not expose veteran/mercenary data, so the option only duplicated a risk sort. Existing stored `veterans` values migrate to `loot`.
- Expedition/mercenary decisions keep all four policies; only the drone dropdown changed.


---

# Part 25 — Preflight, Transition, Mail and Route Access Audit (2.0.2-salta.258)

- `JobPreflight` now mirrors `RouteExecutor`: it checks the current endpoint and its direct/current-node route before falling back to the home route. A target reachable directly is no longer skipped because the home path crosses a maintenance node.
- HACK capability checks consider routes from the current endpoint as well as home. A route that needs no HACK from the current endpoint is not blocked by a home route that does.
- Preflight blocks only `NO_SOFTWARE` and `NO_HARDWARE`. `NO_BOOTABLE_COMBINATION` is treated as a post-take loadout problem, matching the take-first File Decryption flow.
- `LoadoutService` always invalidates its capability cache after a failed or unverified apply, and returns `partial: true` when software/hardware was already changed before the failure. The target software is now re-equipped unconditionally after the hardware swap; it had been unequipped first and could previously be skipped.
- `MailService.claimForSource` marks a source claimed only when the claim completed without failures and without `stashFull`.
- Auto Mail schedules a five-minute retry for transient whole-collect failures (timeout, socket, tab, bridge, temporary).
- Auto Finish's prefetched fast path now checks the retry-exhausted budget, and Job Queue guards a missing auto-dismisser instead of using a non-null assertion.
- Auto Daily no longer calls `solveHack` when the daily state cannot be read; it records a loading/waiting state and uses the existing short-retry schedule.
- `RouteExecutor` ensures target access when the player is already at the target endpoint and reports `accessEnsured` so Job Routing and Valuable do not repeat the login/access command.


---

# Part 26 — Retry Failed Markets Inside the Auto Jobs Queue (2.0.2-salta.259)

- `JobMarketSync.syncAll()` now performs one retry pass for markets that failed transiently on the first pass, inside the same `NetworkOperationQueue` Auto Jobs operation.
- The retry pass waits 1.5–2.5 seconds, refreshes the network snapshot, and retries only transient/network/route failures. Maintenance failures are left for the next scheduled cycle.
- A successful retry replaces the failed market entry, appends its jobs, and publishes the partial snapshot so the UI leaves the "data fetch failed" state without waiting for the next Auto Jobs interval.
- Retry logs use `Market retry complete` / `Market retry failed` with an `attempt: retry` field; initial-pass logs keep their existing messages.
- `isRetryableMarketFailure()` is exported for tests and does not retry `TARGET_IN_MAINTENANCE` / `MAINTENANCE_BLOCKED`.


---

# Part 27 — Loadout Serialization, Best Semantics and Pacing (2.0.3-salta.263)

- `LoadoutService.ensure()` and the manual equip/unequip handlers now share one mutation queue. UI, decrypt, HACK and SEARCH can no longer interleave unequip/equip commands. The runtime is re-read inside the serialized section.
- The capability cache TTL is reduced to 5 seconds, entries are pruned and bounded to 64, and the runtime fingerprint includes hardware consumption/PSU specs. Apply, verify, manual mutations and a game tab becoming ready invalidate the cache immediately.
- `best` semantics changed: when the current hardware can already run the target software, the current plan is kept (no hardware or PSU churn). When a hardware change is required, the highest ability power is selected and the max-PSU policy chooses the strongest bootable PSU. `weakest` still minimizes ability power and PSU.
- The Loadout page button label now says “keep current if sufficient”.
- Apply steps are listed up front, sleep only between commands (not after the last one), support configurable command gaps, and retry a rate-limited command after a 3-second backoff.
- The capability cache key includes PSU policy versions; `MaxPowerPsuPolicy` and `MinPowerPsuPolicy` now use `psuProtection` as an equal-power tie-break before the current-PSU preference.
- `hardwareOrder()` falls back to CPU/GPU before PSU when current hardware specs are missing, instead of assuming zero draw.
- Fallback software (`fallbackToAnyAbility`) is rejected for positive power requirements; it is only valid for the unknown-file-type capability check.
- File Decryption no longer applies DECRYPT before routing. It takes the job, routes/accesses the target, then applies DECRYPT only if the file is not already decryptable. This avoids a DECRYPT → HACK → DECRYPT duplicate swap.
- Valuable SEARCH caches the last successful `(server type, power, strategy)` alongside `LoadoutService.revision()` for at most 30 seconds; consecutive same-type servers skip the read/optimize cycle, while any HACK/manual mutation forces a fresh SEARCH plan.
- The loadout trace now includes strategy, policy ID/version, fallback usage and `keptCurrentHardware`.
- Added tests for current-hardware retention, max-PSU selection after a required swap, PSU protection tie-breaks, fallback rejection, concurrent ensure serialization, rate-limit backoff and software re-equip after a hardware swap.

---

# Part 28 — Release 2.0.3-salta

- Consolidates the post-2.0.2 automation fixes: decrypt jobs take first, market sync retries failed markets in the Auto Jobs queue, and job preflight mirrors direct/current-endpoint routing.
- Loadout changes keep the current sufficient hardware under `best`, serialize UI/automation mutations, shorten capability-cache TTL, retry rate-limited commands, and avoid a duplicate DECRYPT→HACK→DECRYPT swap.
- Mail partial claims stay retryable, transient Auto Mail failures retry in five minutes, Auto Daily waits when its state is unavailable, and target access is ensured when the player is already at the target endpoint.
- Release identity: `package.json.version = 2.0.3`, `cor3Fork.releaseLabel = salta`, tag `v2.0.3-salta`; the local build counter remains separate from the release version.


---

# Part 29 — Version Header in Automation Debug Logs (2.0.3-salta.264)

- The background worker now writes `COR3 Helper initialized — <version>` to the global log at startup, including `version`, `displayVersion`, `build`, `phase` and `initializedAt`.
- The Automation/Developer debug console prepends a synthetic status line on every load/refresh: `COR3 Helper <version> · logs loaded/refreshed · N line(s)`, with the run ID and reason in `data`. It is included in Copy/Export but not persisted into the background buffer.
- The first line therefore always identifies the running build, even when the underlying log buffer contains older session lines.
- Log refresh triggers documented: initial Developer page load, manual Refresh, live refresh every 2 seconds while an automation is running, Auto Jobs/Auto Daily portal events, and tab/page re-entry.
- Global logs remain capped at 500 entries, persisted in `chrome.storage.session` for up to 24 hours, and cleared by the DevTools Clear action; run logs remain in-memory per run (20 runs × 500 lines).


---

# Part 30 — Decrypt File Type Isolation (2.0.3-salta.265)

- `decryptFileType()` now reads file extensions only from decrypt-related conditions (`DecryptFile`, `DecryptDownloadedFile`). A download/upload condition carrying a generic `.enc` or `.bin` no longer overrides the real decrypt extension (for example `.eb52x`).
- Concrete file names from the decrypt condition, `fileInfo`, and the downloaded file are considered, and a real format is preferred over a generic `.enc`/`.bin` wrapper.
- `findDownloadedFile()` uses decrypt-only condition references and requires `job.fileInfo`/reference matches to match the resolved expected extension. This prevents selecting an unrelated `.enc` download by ID/name.
- Added tests for `.enc` plus `.eb52x` in mixed conditions, generic decrypt extensions, downloaded-file preference, and mixed download/decrypt references.


---

# Part 31 — Download Suffix, Lock Diagnostics and Bridge Guard (2.0.3-salta.266)

- Data Download/Decrypt & Extract now matches a downloaded encrypted file by base name when the server file suffix changes (for example `report_8918.dat` → `report_8918.eb54x`).
- The decrypt target prefers the actual downloaded file name (`preferFileName`) over a server-side/condition suffix, while still preferring real formats over `.enc`/`.bin`.
- Decrypt preflight treats `.enc`/`.bin` as unknown wrapper extensions and falls back to “owns any DECRYPT software” instead of blocking on the wrapper.
- Auto Expedition logs the rejected candidate list (status, market, cost, risk) and the active max-price/mode when no mercenary matches; selection behavior is unchanged.
- Auto Finish “selection skipped every job” and run selection logs now include per-job skip reasons and minigame lock expiry, making locked jobs distinguishable from capability/type/completion skips.
- `BridgeServer` no longer throws while auditing a malformed `{ ok: false }` handler result; the Auto Finish run handler also supplies a fallback error object. This addresses the observed `auto-finish.run: Cannot read properties of undefined (reading 'code')` failures.
- Added tests for changed download suffixes, downloaded-file preference, and generic `.enc` preflight fallback.


---

# Part 32 — Expedition Total Cost Cap (2.0.3-salta.267)

- Expedition configure responses can contain both a root `cost` (initial hire fee) and a nested `totalCost` (final cost). `totalCostInfo()` now searches for an explicit `totalCost` at any depth before falling back to `cost`/`price`.
- `ExpeditionService.candidates()` marks a candidate `costEstimated: true` when only the initial price is available. `selectMercenary()` excludes estimated candidates whenever a max-price cap is enabled, so an unknown initial fee cannot pass as the total.
- `ExpeditionService.configure()` now returns the configured response instead of discarding it.
- Before the irreversible launch, `launchExpedition()` verifies the configured total cost against the cap and aborts with a logged error if the total is unavailable or exceeds the cap. This prevents a launched expedition from exceeding the configured maximum even if candidate ranking used a different cost value.
- Auto Expedition diagnostics now include `costEstimated` per rejected candidate.
- Added tests for nested totalCost preference, price-only estimation, candidate extraction, and capped selection.


---

# Part 33 — Release 2.0.4-salta

- Release `2.0.4-salta` consolidates the post-2.0.3 fixes: expedition total-cost cap and configured-cost launch guard, decrypt/download suffix isolation, bridge audit guard, Auto Expedition/Auto Finish skip diagnostics, and version headers in automation debug logs.
- Release identity: `package.json.version = 2.0.4`, `cor3Fork.releaseLabel = salta`, tag `v2.0.4-salta`; the local build counter remains separate.


---

# Part 34 — Zero-Power Decrypt Analysis Retry (2.0.4-salta.269)

- `canDecrypt=false` with `decryptPower=0` after a loadout is ambiguous: it can mean already decrypted, stale analysis, or no decrypt software. The job service now attempts `decrypt.file` instead of immediately returning `DECRYPT_POWER_INSUFFICIENT`.
- The game's `file-already-decrypted` / `cannot-read-sai-file` path still completes the job; missing software/other failures propagate as retryable action errors.
- Added concise diagnostics: `Decrypt loadout ready` (target, required/plan power, software/hardware) and `Decrypt analysis after loadout` / `Decrypt power still insufficient after loadout`.
- Added a regression test for the stale/zero-power attempt path.


---

# Part 35 — Loadout Latency and Take-First Decrypt Locks (2.0.4-salta.270)

- Loadout `get.options` requests now allow 35 seconds in both the content bridge and the game socket hub (previously 18 s / 15 s), covering slow responses that were being reported as `RUNTIME_UNAVAILABLE`.
- `LoadoutService` now caches optimized plans for 60 seconds by ability/target/requiredPower/strategy/policy plus the runtime fingerprint. Repeated decrypt jobs with the same target avoid recomputing the exhaustive plan; inventory/catalog changes invalidate the fingerprint.
- Decrypt jobs are no longer blocked by the minigame-lock preflight. They are taken first and the execution service re-checks the lock after take, so the job is visibly accepted before a lock failure/retry.
- Added a preflight test for taking a File Decryption job while the minigame is locked.


---

# Part 36 — Complete Claimable Jobs Before Locks/Budgets (2.0.4-salta.271)

- Auto Finish now treats `alreadyTaken && canComplete` jobs as claim-only. They bypass retry-exhausted budgets, minigame locks and the completed-job cache, because only `job.complete` remains; no minigame needs to run.
- This prevents a decrypted/claimable job from being stranded when a stale lock or retry budget still applies. `JobExecutionService` already returns to `complete()` before take/preflight for this state; the selection layer now lets those jobs reach it.
- Added a regression test for completing a claimable taken job without taking it again.
- Carried the loadout latency work: 35 s `get.options` timeouts, 60 s optimized-plan cache, and take-first handling for decrypt jobs while the minigame is locked.


---

# Part 37 — Release 2.0.5-salta

- Release `2.0.5-salta` consolidates the post-2.0.4 loadout and completion fixes: 35 s loadout request window, 60 s optimized-plan cache, take-first decrypt jobs during minigame locks, zero-power decrypt attempts, claim-only completion bypassing stale locks/retry budgets, and expedition/download/bridge hardening.
- Release identity: `package.json.version = 2.0.5`, `cor3Fork.releaseLabel = salta`, tag `v2.0.5-salta`; the local build counter remains separate.


---

# Part 38 — Poll Stale Market Resets Sooner (2.0.5-salta.273)

- Auto Jobs previously waited the configured interval (often 60 minutes) when every cached market reset time was already in the past. The game had not published the next reset yet, so new jobs that appeared after a reset stayed invisible until the interval or a manual/forced run.
- `scheduleNextRefresh()` now detects an all-stale reset snapshot and polls at `min(configured interval, 10 minutes)` until a future reset or new jobs appear.
- A regression test covers the stale-reset schedule.


---

# Part 39 — Wake at Market Reset Countdown (2.0.5-salta.274)

- Auto Jobs now always considers future market `resetAt` values when scheduling, even when current jobs are still pending. It wakes at the earliest reset + 30 s if that is sooner than the normal polling interval; otherwise it keeps the normal interval.
- This makes the market refresh countdown trigger an actual refresh instead of waiting up to the full Auto Jobs interval after a reset.
- Added a regression test for a future reset arriving before the interval while jobs are still pending.


---

# Part 40 — Auto Jobs state truth, retry policy and market freshness (2.0.6-salta.297)

- Every Auto Finish cycle now persists and publishes a report, including "nothing runnable" passes. Previously a blocked cycle returned early, so the UI kept the previous run report and could show a claimable job with no tag at all.
- Job status tags are derived from persisted completion state (`completedJobs`) first, then the latest run report, then the live snapshot (`ready to claim`). A completed job always shows `done` for its market reset.
- Failed markets keep the previous per-job report rows and are marked `stale`; the market list and Overview show the last refresh age.
- Claim-only jobs (`alreadyTaken && canComplete`) are selected before target-server, type, lock and retry-budget checks, and completion no longer requires a target server. This fixes claimable decrypt jobs being skipped after manual minigames.
- Retry budgets ignore network/maintenance/minigame-lock failures, refresh after a 10-minute quiet period, and are reconciled when the market reset changes. Minigame locks are reconciled with the reset and cleared by a force run.
- Removed the hardcoded D4RK RM7CE bug filter; the affected job types are attempted normally again.
- Market sync fetches `get.jobs` first and treats options/lots as optional parallel requests, so a slow shop does not hide jobs. A fresh, fully healthy snapshot suppresses repeated ready-driven full refreshes. The market retry delay is longer, and game-pushed snapshots also update the persisted market cache.
- Added version label normalization: a display version keeps only the newest build counter (`2.0.5-salta.272` instead of `2.0.5-salta.272.270`).


---

# Part 41 — Per-market refresh and push-first cache (2.0.6-salta.297)

- Auto Jobs no longer refresh all four markets on every trigger. `ensureInfo` selects only markets whose `updatedAt` is older than their TTL: 60 seconds in steady state, 15 seconds within two minutes of a known reset. A recent game push therefore makes a ready/scheduled pass a no-op.
- A trigger that arrives while a cycle is running is coalesced and re-checked after the cycle instead of being dropped.
- The deferred retry pass and the Auto Finish retry alarm refresh only the markets that still have retryable work.
- Options/lots are cached in the content script for five minutes; market refreshes only fetch `get.jobs` in steady state.
- The network map TTL is 60 seconds. Single-market syncs reuse the cached map and force a refresh only when routing fails; the job preflight refreshes a maintenance-blocked map after 30 seconds instead of 120.
- Market reports preserve rows for markets that were not refreshed, so per-market passes do not blank statuses for the other markets.


---

# Part 42 — Decrypt file matching, minigame locks and worker log noise (2.0.6-salta.297)

- A downloaded encrypted file is now matched to a job by the base name from its decrypt conditions as well as the file id/name. Previously `Decrypt & Extract` tried to match `export_9724.txt` against `export_9724.ab52p`, found nothing, and then attempted completion, producing `job-conditions-not-met`.
- The `alreadyTaken` completion fallback for a missing decrypt file was removed. It masked the real file-matching failure and consumed retry budgets.
- Decrypt jobs are no longer taken while the game reports a global minigame lock. The Auto Finish selection reads the lock once, skips decrypt jobs with a lock reason, and schedules the retry at lock expiry. The execution service and preflight also refuse to take a decrypt job while locked.
- The minigame solve path now uses the same auto-solver switches as the background tick. A disabled solver returns immediately (`solver disabled for <kind>`) instead of waiting 30 seconds; the job is skipped as a capability gap and gets a 10-minute cooldown, and the detected kind/result is logged.
- When every decrypt minigame solver is disabled, the decrypt preflight skips the job before take.
- Startup no longer runs a full market refresh on every service-worker restart when a persisted snapshot exists. A `system` initialization line is logged once per browser session; later worker starts log at debug level.
- Network market sync waits briefly after an endpoint change and retries transient `market-not-reachable` responses three times with increasing delays.


---

# Part 43 — Phase 1: file-scoped minigame locks and market-task solver behavior (2.0.6-salta.297)

- Removed the global minigame-lock gate from Auto Finish, job preflight and the execution pre-take path. A lock now only blocks the job that owns it (`JobLockRegistry`); the game protocol exposes a single lock timestamp without a file/job id, so it is never interpreted as a lock for every decrypt job.
- Market-task automation always calls the minigame solver. The auto-solver switches (`autoDecryptEnabled`, `autoIceWallEnabled`, `autoSimpleDecryptEnabled`) only control the background tick that reacts to minigames opened outside a market task; `JobPreflight` and the market-task execution path no longer read them.
- `JobPreflight` now checks the current job's persisted lock before take. Claim-only jobs bypass preflight and are still completed.
- The execution service no longer reads the hub's single `latestMinigameLock()` at all. A lock is persisted per job only when the current operation's error carries `lockExpiresAt`/a lock message. This avoids attributing one file's lock to another file.
- The background auto-solver tick still uses the solver switches; `game.solveMinigame` called by a market task allows all solver kinds.


---

# Part 44 — Phase 2A: run semantics, reset reconciliation and unknown reset (2.0.6-salta.297)

- `AutoFinishRunOptions` separates `forceRefresh`, `retryFailed`/`resetRetryBudget` and `clearLocalState`. A force refresh reloads market data but preserves `completedResets`/`completedJobs`; only `clearLocalState` clears completion records. `retryFailed`/`resetRetryBudget` clear retry attempts and locks without touching completions.
- The bridge `auto-finish.run` keeps its `force` boolean and maps it to `forceRefresh` only.
- `JobLockRegistry.reconcileResets` now accepts only known string resets. A missing market (sync failure/unknown) or an unknown previous reset does not clear attempts or locks; only a known reset change does.
- Completion suppression uses `isCompletedForReset`: an unknown current reset keeps a persisted completion suppressed; a known different reset releases it. A completion recorded while the reset was unknown is stored as the `unknown` marker and is not pruned; it is not applied to a later known reset.
- Added tests for force/retry/clear semantics, retry-budget reconciliation with missing/unknown resets, cross-market isolation, unknown completion suppression, and unknown reset persistence.


---

# Part 45 — Phase 2B: continuous Endpoint snapshot propagation (2.0.6-salta.297)

- `RouteExecutor` reports `finalEndpoint`: the target on success, and the last intermediate or starting endpoint actually confirmed on failure. An unconfirmed target is never reported.
- `MarketSyncService` forwards the confirmed endpoint on success and on `MARKET_FETCH_FAILED`/`ROUTE_FAILED`, so a market request failure does not discard the position reached by routing.
- `JobMarketSync.syncAll` now keeps a single evolving `currentSnapshot` across markets. Each market starts from the endpoint confirmed by the previous market instead of the initial map snapshot. The retry pass starts from the refreshed map when available and otherwise from the last confirmed endpoint.
- The failed-job dismisser follows the same rule: scan and refresh calls for later markets start from the endpoint confirmed by earlier calls, including confirmed positions from failed routes.
- Added tests for A→B→C→D propagation, market-request failure, route failure with and without a known position, cross-market isolation, retry-pass snapshot source, and dismisser propagation.


---

# Part 46 — Phase 3A: Job State Store and lifecycle records (2.0.6-salta.297)

- Added a durable local `JobStateStore` for per-job lifecycle records. It does not replace Auto Jobs snapshots, `completedJobs`/`completedResets`, `JobLockRegistry`, game `recentJobs` or `canComplete`; it exists to give Phase 3B a local history for reconciliation.
- Identity is `{ marketKey, jobId, resetAt }`. Records are isolated by market and reset; `null` and Phase 2A's `'unknown'` reset both normalize to an unknown key and never match a known ISO reset.
- Records are split across eight versioned storage shards (`v2.job.state.0` … `v2.job.state.7`) with a serialized read-modify-write queue per shard, so unrelated jobs do not clobber each other and no single unbounded map is rewritten on every transition.
- Startup pruning removes terminal/observational records older than seven days. `taking`, `taken`, `executing`, `waiting-minigame`, `ready-to-claim` and `claiming` are never pruned because they may still be needed for recovery.
- `JobStateRecorder` records `available` before preflight, `taking` immediately before the take request, `taken` only after take succeeds, `executing` before job actions, `ready-to-claim`/`claiming` before complete, and `completed` only after complete succeeds. Complete timeouts/lost replies are recorded as `unknown`; preflight/no-server/unsupported/route blockers as `blocked`; per-job minigame failures as `waiting-minigame`.
- Recording is observational: a storage read/write failure is logged and never blocks take, complete or the existing recovery paths.
- Added tests for identity isolation across market/reset/unknown, persistence across a new store instance, concurrent writes, pruning that preserves in-flight records, take/complete boundary ordering, timeout handling, write-failure logging, and token redaction.


---

# Part 47 — Phase 3B: job state reconciliation and recovery (2.0.6-salta.297)

- Added `JobStateReconciler`, an application component that compares local lifecycle records with one successful, non-stale market snapshot. It never sends take/complete and never creates a recovery queue.
- Game evidence used: active market rows (`alreadyTaken`, `canComplete`) and explicit `skippedJobs` statuses (`completed`, `expired`, `failed`). Absence from both lists is treated as insufficient evidence and stays `pending` for protected local states.
- Identity remains `{ marketKey, jobId, resetAt }` with the Phase 3A normalization. Known-reset reconciliation only reads the same known reset; unknown-reset records are never migrated to a known reset.
- Safe recovery reuses the existing `alreadyTaken && canComplete` claim-only path. A `taking`/`taken`/`claiming`/`unknown` record that is explicitly `taken-claimable` becomes `ready-to-claim`; the normal scheduler still performs the completion.
- `claiming`/`unknown` plus a taken-but-not-claimable row stays `pending`: a failed complete is not inferred from `canComplete = false`, and take is never resent.
- Explicit remote `completed`/`expired`/`failed` updates local status. A local `completed` record is never cleared by a weaker/failed/taken/open observation (reported as conflict).
- Reconciliation is triggered per successful market from `JobMarketSync.syncAll` and from the manual single-market sync path. Failed market syncs never reconcile, and active jobs (runner/queue/auto-finish progress, or a newer local timestamp) are skipped.
- Store write failures return `false` from the recorder and are reported as `failedWrites`; a failed write is not counted as a successful recovery. `completedJobs` / `completedResets`, locks, retry budgets and the existing execution paths are unchanged.
- Reconciled terminal records become eligible for the existing seven-day prune; protected in-flight states are still never time-pruned.


---

# Part 48 — Phase 3B.1: reconciliation boundary review (2.0.6-salta.297)

- Tightened the `available` observation: `taking`, `taken`, `executing`, `waiting-minigame`, `ready-to-claim`, `claiming` and `unknown` now stay `pending` instead of being rewritten to `available`. A successful open row does not prove that an earlier take/complete request never reached the game, and treating it as proof invited duplicate-request risk.
- Non-protected states keep the existing behavior: `blocked`/`failed`/`expired` may reconcile to `available`; a local `completed` record still conflicts and is never cleared.
- Active-execution identity is now `{ marketKey, jobId }`, not `jobId` alone. `AutoJobRunner` and `JobQueueCoordinator` expose active keys, and `AutoJobQueueService` progress now carries `marketKey`. This prevents a running home job from masking the same job id in another market.
- Reset is not part of the active key because live `JobOffer`/queue progress does not carry it. This is conservative: an active market/job pauses reconciliation for both reset identities, while the reconciler only processes the current reset.
- If active detection throws, the reconciler logs a warning, treats the job as active, and preserves the local record.
- Existing Job State Store, completed records, locks, execution flow and queue algorithm are unchanged.


---

# Part 49 — Phase 3C.1: single completion write API (2.0.6-salta.297)

- Added `CompletionRecordWriter`, an application-layer single-record API over the existing `completedJobs` map. It validates a non-empty market/job and a known reset, rejects `null`/`'unknown'`, and returns `COMPLETION_IDENTITY_INCOMPLETE`, `COMPLETION_RESET_MISMATCH` or `COMPLETION_STORE_FAILED`.
- `AutoFinishStateStore.recordCompletion()` performs the read-modify-write in one serialized queue slot, merging only `completedJobs[jobId]`. It never replaces `completedResets`, `last` or other job entries.
- Repeating the same job/reset returns `already-recorded`. A different known reset for the same job id is reported as a mismatch and leaves the old record untouched; this API does not guess reset advancement.
- Store reads now wait for queued writes, and `set()` shares the same queue so a run finalize cannot clobber an in-flight single completion.
- The legacy completion map has no market identity. Results expose `identityScope: 'job-id-only'`; a cross-market same-id/same-reset write is reported as already recorded, while a different reset is refused without overwriting.
- The writer is not wired into the reconciler, take/complete flow, lock registry, UI or auto-run scheduling. Existing `completedJobs`/`completedResets` readers and reset semantics are unchanged.


---

# Part 50 — Phase 3C.2B: market-scoped completion store (2.0.6-salta.297)

- Added `v2.auto-finish.completedJobs`, a versioned sidecar with shape `byMarket[marketKey][jobId] = resetAt`. Legacy `v2.auto-finish` and its schema 1 are unchanged.
- `MarketCompletedJobsStore` implements an atomic read-modify-write queue. Different markets/jobs never share a key, and a same-key concurrent compare-and-set has one winner.
- `CompletionRecordWriter` now targets the sidecar. It validates a known market/job/reset, rejects `null`/`'unknown'`, and returns `COMPLETION_IDENTITY_INCOMPLETE`, `COMPLETION_RESET_MISMATCH` or `COMPLETION_STORE_FAILED`.
- Reset advancement is opt-in through `expectedExistingResetAt`: omitted means no overwrite, `null` requires an absent record, and a string replaces only when that exact reset is current. There is no unconditional overwrite path.
- Added `isCompletedForMarketReset()` and `MarketCompletionReader` for market-scoped queries. They never read the legacy jobId-only map; an unknown current reset suppresses only an existing market/job record.
- The sidecar is not wired into the reconciler, `finalizeAutoFinish`, Auto Finish selection, UI or portal. Legacy completion records remain untouched and are not migrated.


---

# Part 51 — Phase 3C.2C: market-scoped completion business cutover (2.0.6-salta.297)

- Auto Finish selection, completion suppression, `allMarketsCompletedForCurrentReset()`, final reports and UI status now read `v2.auto-finish.completedJobs` by `{ marketKey, jobId }`. `isCompletedForReset()` remains in the codebase for legacy tests but has no production caller.
- `finalizeAutoFinish()` writes done jobs through `CompletionRecordWriter` only. It reads the sidecar for `expectedExistingResetAt`, allows advancement only when the existing reset is older, retries once after a concurrent mismatch, and logs skipped/failed writes. A failed sidecar write is reported as `completionWriteFailures` and never counted as a recorded completion.
- Legacy `completedJobs` is preserved verbatim (no prune, no additions) and exposed separately as `legacyCompletedJobs`. UI status carries both maps; the automation card shows market-scoped completed and legacy-unknown counts separately, and job tags use a composite market/job UI key so identical ids in different markets do not share a tag.
- `MarketCompletedJobsStore` is wired into the core stores and Auto Finish dependencies. Clear Local State deliberately still targets only the legacy map in this phase; sidecar cleanup remains a later task.


---

# Part 52 — Phase 3C.2D: completion lifecycle management (2.0.6-salta.297)

- Clear Local State now calls `MarketCompletedJobsStore.clear()` and resets the Auto Finish in-memory sidecar snapshot before selection. Store writes and clear share one queue, so older queued writes finish before the clear and later writes are new post-clear records.
- A clear failure rejects the run (`NETWORK_OPERATION_FAILED` through `runExclusive`) and leaves the previous in-memory snapshot intact instead of reporting a successful reset.
- Successful, non-stale market syncs call `pruneMarketBeforeReset(marketKey, resetAt)`. It removes only records in that market whose stored reset parses and is strictly older; equal/newer/invalid resets and other markets are untouched. Job absence never deletes a record.
- Prune is idempotent and runs through the store's write queue. A prune concurrent with a new completion keeps the newer record.
- Auto Finish tracks `completionStateStatus` (`not-loaded`/`loaded`/`unavailable`). A sidecar read failure no longer becomes an empty map: runs that need completion state reject, Auto Jobs will not mark all markets complete, finalize skips completion writes, and the UI shows “Completion state unavailable”.
- Restore/read results are guarded by a revision counter so an older async read cannot overwrite a newer prune/finalize/clear snapshot.
- Legacy `v2.auto-finish` schema and records remain untouched; `completedResets` keeps its market-level meaning.


---

# Part 53 — Phase 3C.3: market completion reconciler bridge (2.0.6-salta.297)

- `JobStateReconciler` now receives the same `MarketCompletedJobsStore` singleton used by finalize, Auto Finish, market-sync pruning and clear. It does not construct a private store.
- When the remote observation is explicitly `completed` and the current reset is known, the reconciler writes `{ marketKey, jobId, resetAt }` through `CompletionRecordWriter`. `taken-claimable`, `available`, `taken`, `expired`, `failed`, absent and unknown-reset observations never write.
- The bridge reads the sidecar for compare-and-set, advances an older reset, preserves a newer one, retries a concurrent mismatch, and is idempotent for the same reset.
- A completion read/write failure is reported as `completionFailures` and leaves the Job State record in its previous non-completed state. The next successful market sync re-observes the completed row and retries; no legacy compensation or unconditional overwrite is used.
- Job State is only advanced to completed after the sidecar result is confirmed (or the reset is unknown, in which case no sidecar write is attempted). `canComplete` remains claimable evidence, never completion evidence.
- Reconciler result diagnostics now include `completionWrites` and `completionFailures`.


---

# Part 54 — Phase B1: solver completion handoff (2.0.6-salta.297)

- `JobExecutionService.decryptAndComplete()` no longer immediately fails when `desktop:decrypt.file` times out. It polls the existing after-take job refresh for up to 10 × 3 s for a row that is both `alreadyTaken` and `canComplete`.
- A claimable row is passed to the existing completion retry path with minigame reopening disabled. Solver success is never assumed to mean the reward is claimed; only the remote row plus an explicit complete request can do that.
- If no claimable row appears, the job remains retryable and no Complete is sent. No second Take is issued and the same minigame is not reopened by the handoff path.
- This also covers background Auto Solver takeover without adding a solver-to-runner notification: the background solver may finish after the execution promise ends, and the next job refresh exposes the claimable state.
- Existing minigame solver architecture, activeSession, Take/Complete protocols, claim-only path, locks and market-scoped completion store are unchanged.


---

# Part 55 — Phase B1.2: handoff safety hardening (2.0.6-salta.297)

- `JobRouting.refreshJobAfterTake()` now returns `fresh`, `missing` or `unavailable` (failed is an `Err`), and never returns the old job as if it were fresh. The refresh request accepts a remaining-time timeout through the internal tab/content/hub path.
- `waitForClaimableJob()` accepts only `fresh` rows whose `jobId`, `marketId` and `marketKey` match the execution context. Missing/failed/unavailable ends handoff without using old data, and a hard 30 s deadline prevents another refresh.
- `Complete` failures from timeout/socket/message-channel loss are marked unconfirmed. `completeAfterDecrypt()` stops immediately instead of sending up to four Complete requests; the job remains unknown/incomplete for later market/reconciliation recovery. Explicit business failures keep the existing bounded retry.
- Added tests for refresh outcomes, cross-market identity, hard deadline, unconfirmed Complete timeout/transport errors, and preserved explicit-failure retries.
- Reset identity remains `UNKNOWN`: `JobOffer` and after-take refresh do not carry a trustworthy market reset, so no resetAt was fabricated or added.


---

# Part 56 — Phase B1.4A: reset identity guard (2.0.6-salta.297)

- `JobRefreshOutcome.fresh` now carries `resetAt` from the same `fetchMarketJobs` response that produced the job. Missing reset is represented as `null`, never backfilled from a stale snapshot or another market.
- `JobExecutionService` passes the execution identity reset from `JobStateSession.key.resetAt` into the solver handoff. Both expected and refreshed resets are normalized with the existing `normalizeJobStateResetAt`, require a parseable value, and must match exactly.
- Handoff still requires fresh status, matching `jobId`, `marketId`, `marketKey`, and `alreadyTaken && canComplete`. Missing, invalid, mismatched, missing/unavailable/error refresh all stop before Complete.
- The execution reset is never updated to a refreshed value; a Reset change during solving fails closed. If the Job State session is absent, the handoff fails closed.
- No `JobOffer` change, Take/Complete protocol change, Solver change, Runner/Queue change, Completion Store change or Reconciler rule change.


---

# Part 57 — Phase B1.4B: Complete error classification (2.0.6-salta.297)

- `GameError` now carries an optional `unconfirmed` flag. `ChromeTabJobActionAdapter.complete()` catches tab transport throws and marks missing/invalid/no-code responses as unconfirmed; `ChromeTabJobCommandAdapter` does the same for its command path.
- Explicit game business error codes are preserved and remain explicit failures. `NO_COR3_TAB` is confirmed not sent and keeps the existing bounded retry path.
- `unconfirmedCompleteError()` respects the explicit flag, then the known transport code set, including `JOB_ACTION_FAILED` and `JOB_COMMAND_FAILED`. `completeAfterDecrypt()` stops immediately on unconfirmed and never writes completed.
- `lifecycleStatusForFailure()` accepts `unconfirmed` and maps it to `unknown` even when the message does not contain a timeout keyword.
- Added adapter classification tests, Complete call-count tests, lifecycle unknown propagation, confirmed-not-sent retry, and Reset Identity Guard regression.

---

# Part 58 — Phase B1.4C: Complete unknown recovery integration (2.0.6-salta.298)

- An unconfirmed Complete (timeout, lost response, transport failure, or an unrecognized game error code) stays `unknown`; it is never turned into `completed` or a normal `failed`.
- Recovery after unknown is limited to an explicit remote `completed` observation from a successful, non-stale market sync.
- `taken`, `alreadyTaken`, `canComplete`, `alreadyTaken && canComplete`, `available`, and `absent` cannot promote `unknown` to `completed`. A claimable remote row recovers only to `ready-to-claim` and still goes through the normal Complete path.
- The Completion Sidecar bridge is written before Job State becomes `completed`. A failed or unavailable sidecar blocks the Job State transition and is retried by a later sync.
- An unparseable reset is never bridged (`skipped-unknown-reset`), and reset/market isolation prevents cross-reset or cross-market completion inheritance.
- Integration coverage combines `JobExecutionService`, `JobStateStore`, `JobStateRecorder`, `JobStateReconciler`, `MarketCompletedJobsStore`, `CompletionRecordWriter`, and the Auto Finish completion predicate.

---

# Part 59 — Phase B1.4E: Error provenance and Complete response guard (2.0.6-salta.299)

- `gameError()` now marks a locally synthesized fallback code with `unconfirmed: true`; a server-provided string code is preserved, but unknown codes still default to unconfirmed Complete handling.
- `GAME_JOB_FAILED` is removed from `EXPLICIT_COMPLETE_CODES`: both server-provided and fallback forms are unconfirmed and never trigger an immediate Complete retry.
- `jobCommand()` delegates to an action-aware interpreter. `job.complete` requires a non-empty response payload; missing, `null`, empty object/array/string responses become `COMPLETE_RESPONSE_INVALID` with `unconfirmed: true`.
- Take and Dismiss keep their existing success and error behavior; no data guard is applied to them.
- Socket frame-level tests cover fallback provenance, explicit codes, invalid Complete payloads, and Take/Dismiss regression.
- The exact Complete success payload schema is still unknown; the guard checks payload presence only and fails closed.

---

# Part 60 — Phase B1.4F: Complete ACK semantics correction (2.0.6-salta.300)

- The game client resolves a matching action with a falsy `error` as success and does not require a data payload. The extension now follows that ACK semantics.
- `hasVerifiableCompletePayload()` and `COMPLETE_RESPONSE_INVALID` were removed; empty `undefined`/`null`/`{}` ACKs now complete normally.
- `parseGameFrame()` validates only the Socket.IO envelope: `42` prefix, JSON array, string event name, object payload. Malformed or unparseable frames are ignored and the request times out as unconfirmed.
- Request association remains Socket.IO `event:action` based; no request id was introduced.
- `EXPLICIT_COMPLETE_CODES` now contains only local pre-send failures: `NO_COR3_TAB` and `INVALID_JOB`. `AUTH_REQUIRED` / `AUTH_EXPIRED` were removed because they are not produced on the job command path and lack Complete rejection evidence.
- Empty ACK, malformed frame, fallback provenance, B1.4A–B1.4E regression and Take/Dismiss semantics are covered by tests.

---

# Part 61 — Phase B1.4G: Completion persistence invariant (2.0.6-salta.301)

- Successful Complete ACK now persists the market-scoped Completion Sidecar before Job State transitions to `completed`.
- The service uses the shared `CompletionRecordWriter` with reset-aware CAS: absent → write, same reset → idempotent, older reset → advance, newer/invalid reset → fail closed.
- Sidecar read failure, write failure, unavailable store, missing/invalid reset and CAS mismatch all return an unconfirmed `COMPLETE_FAILED`; Job State stays unknown/claiming until a later sync or Auto Finish writes the sidecar.
- Auto Finish finalize and Reconciler remain idempotent duplicate writers for crash/restart recovery.
- Empty and non-empty Complete ACKs share the same persistence path; ACK payload shape does not affect persistence.
- Integration tests cover Sidecar success/failure/unavailable/CAS mismatch, empty/non-empty ACKs, remote-completed recovery, alreadyTaken/canComplete and repeated completion idempotency.

---

# Part 62 — Phase B1.6: Complete unknown retry barrier (2.0.6-salta.302)

- Unconfirmed Complete is persisted as an optional `unconfirmed` flag on the Job State record, not inferred later from message text.
- The flag propagates through `JobExecutionError` → `AutoJobRunError` → `JobOutcomeInput`/`AutoFinishFailure`.
- `classifyJobFailure()` maps unconfirmed results to non-retry `failed` regardless of timeout/network message text; deferred retry explicitly excludes them.
- `JobExecutionService` checks the persisted barrier before any game action, covering AutoFinish, manual queue and single-job bridge entries.
- AutoFinish runnable selection excludes unconfirmed records by exact `{marketKey, jobId, resetAt}` identity, before claim-only bypass.
- The Reconciler keeps unconfirmed records pending on taken/claimable/available/absent observations; only explicit remote completed + sidecar success clears the barrier.
- Completion Sidecar remains authoritative even for stale claim-only rows, preventing re-completion after remote completion.

---

# Part 63 — Phase B1.7: Unknown reset recovery and barrier durability (2.0.6-salta.303)

- `isCompletionUncertainRecord()` provides a conservative classification for new `unconfirmed` records and legacy unknown `COMPLETE_FAILED`/missing-code records without backfilling stored fields.
- Null-reset uncertain records are not migrated by job id. A later successful, non-stale market sync with explicit remote completed and a validated current reset may write that reset's Completion Sidecar, then mark the original null record completed.
- Taken/claimable/available/absent observations do not release a null-reset or completion-uncertain barrier.
- If the Job State unconfirmed transition fails, `JobExecutionService` writes a durable fallback barrier to the Completion Store (`unconfirmedByMarket` optional map). The execution layer fails closed for the rest of the runtime if that also fails.
- AutoFinish and execution barriers combine Job State records, legacy classification, null-reset barriers, and completion-store fallbacks. A store read failure aborts AutoFinish or blocks execution.
- Completion record writes clear the corresponding fallback barrier atomically; staler/newer reset CAS rules remain unchanged.
- Tests cover null-reset ACK recovery, null-reset retry blocking, cross-reset no-migration, Job State write failure fallback, store unavailable, legacy unknown records, barrier clearing and normal reset paths.

---

# Part 64 — Phase B1.8: Unknown barrier final safety audit (2.0.6-salta.304)

- Session-creation failure no longer skips completion persistence: a resolved reset writes the normal sidecar; otherwise the ACK becomes unconfirmed and a durable fallback barrier is written.
- `JobExecutionService` writes the completion-store fallback before/independent of a Job State session; fallback failure latches the current runtime blocked.
- Fallback barriers are cleared only by an exact known-reset completion. Reset A cannot clear Reset B, Reset B cannot clear Reset A, and unknown barriers are never auto-cleared by a known completion.
- Direct `job.complete` bridge entries now check the same AutoFinish completion barrier; all AutoFinish/prefetched/deferred/scheduled/queue/run entries remain covered.
- Clear Local State clears fallback barriers together with records; clear failure propagates and leaves the prior barrier intact.
- New tests cover session start failure with ACK and timeout, fallback write failure/runtime latch, worker-style new service instance, reset matching table, legacy barriers, direct barrier identity, and clear semantics.

---

# Part 65 — Phase B1.9: Reset identity preservation and direct Complete (2.0.6-salta.305)

- Execution Reset is captured once before `JobStateRecorder.start()` and passed as an override, so Session creation failure cannot lose the start identity and a reset advance during the task cannot relabel completion.
- Session-null ACK without a captured reset fails closed; Session-null unconfirmed writes a durable fallback barrier using the captured reset or `unknown`.
- Direct `job.complete` now resolves an active Job State reset for the job before falling back to the current snapshot; it checks the shared barrier, writes the Completion Sidecar after ACK, updates Job State completed, and writes a fallback barrier on ambiguous results or sidecar failure.
- Direct Complete uses the same `AutoFinish` barrier sources and fails closed when the Job State or Completion Store is unavailable.
- Reset identity decisions are covered by tests for normal Session, reset advance, Session failure, unknown start, cross-reset job id and direct handler paths.

---

# Part 66 — Phase B1.9.1: Direct Complete identity ambiguity (2.0.6-salta.306)

- `resolveDirectReset()` no longer sorts active records by `updatedAt`.
- Zero active records require a parseable current snapshot reset; unknown reset fails before Complete.
- One or more active records must all share one parseable known reset; multiple resets or any unknown reset are `COMPLETE_IDENTITY_AMBIGUOUS`.
- Store failure returns `COMPLETE_BARRIER_UNAVAILABLE`.
- The handler returns the identity error before sending Complete, so no Sidecar, barrier clear or Job State mutation occurs.
- Terminal completed/expired/failed/blocked records do not participate in identity selection.
- Tests cover zero/one/multiple same/multiple different/known+unknown/terminal/store-failure cases and handler no-Complete behavior.

---

# Part 67 — Phase B2.1: Reset-aware refresh scheduling (2.0.6-salta.307)

- Every market is classified as future/past/missing/invalid/stale/unavailable; a future market no longer hides another market's recovery need.
- Past/missing/invalid/stale/unavailable markets get bounded recovery wakes: 60s, 2m, 4m, 8m, capped at 10m. A valid future reset clears the recovery state.
- Scheduled triggers bypass only the 15s min interval; per-market TTL remains active for unrelated future markets. Manual enable remains an explicit full refresh.
- `scheduleNextRefresh()` is serialized and generation-guarded; stale computations cannot overwrite newer decisions. Clear/create failures are logged; create has a bounded retry.
- Reset-relevant snapshot changes (market ok/stale/resetAt) trigger recomputation through a single publish hook; ordinary job/UI snapshot updates do not.
- Alarm status/log events include generation and per-market reset classifications.

---

# Part 68 — Phase B2.1.2: Alarm failure recovery (2.0.6-salta.309)

- Added `AUTO_JOBS_INFO_REPAIR_ALARM` with a dedicated alarm route. Repair never runs the market refresh itself; it asks the coordinator to recompute the latest normal schedule.
- Normal alarm create is confirmed via `Scheduler.get`; failure creates a repair alarm with 30s/60s/2m/5m/10m backoff.
- Repair attempts reset on normal schedule success. Repair creation/confirmation failure is logged and reported as `schedule-unavailable`.
- `AutoJobsStatus` now exposes `scheduleState` and `repairAt`: scheduled, repair-pending, repairing, schedule-unavailable, disabled.
- Normal success clears any repair alarm. disable/helper mode clears both normal and repair alarms and cannot reactivate an Alarm.
- Repair scheduling uses the same generation/queue checks as normal scheduling; stale generations cannot publish or overwrite the latest decision.
- Tests cover normal create failures, clear+create failures, repair creation failure, repair backoff, repair recovery, and the existing scheduling/concurrency suite.

---

# Part 69 — Update check unification and status UI (2.0.7-salta)

- Update checking now runs only in the Background through one `UpdateCheckService`, backed by a versioned `UpdateCheckStore` with a 6-hour TTL, in-flight dedupe and persisted `lastSuccess`.
- `system.updateStatus` reads the cached status only; `system.updateCheck` forces a check. Settings and Popup consume only these bridge endpoints.
- Install, update and startup lifecycle events trigger checks without blocking worker startup or throwing unhandled rejections.
- Settings and Popup share one `UpdateStatus` component: current/latest version, last check time, release link, typed error messages, preserved `lastSuccess` and collapsible technical details.
- Native `fetch` is invoked with the global receiver, fixing `Illegal invocation` failures in the MV3 worker.
- Persisted results are projected onto the strict `UpdateCheckResult` contract, fixing the `source` key rejection that surfaced as "Could not save the update status".
- Storage read failures surface as `STORAGE_READ_FAILED` instead of appearing as an empty cache.
- Verification: 122 files / 995 tests, including service/store/lifecycle coverage and a UI architecture guard against direct GitHub or `UpdateChecker` access.

---

# Part 70 — Transient Complete recovery and claim-only liveness (2.0.7-salta.312)

- `market-not-reachable` and similar server-side busy/rate-limit rejections are treated as transient Complete failures, not unconfirmed results; they no longer create a durable Complete-Unknown barrier.
- Direct Complete paths refresh the job row after a 2s pause and retry up to two times. If a delayed first ACK makes the retry answer "already completed", the result is recorded as a successful completion instead of `unknown`/`expired`.
- `lifecycleStatusForFailure` no longer turns "not reachable" text into an unknown lifecycle record on its own.
- Force run releases stale completion barriers only for jobs whose fresh market row is `alreadyTaken && canComplete`, then runs the normal claim-only path; non-claimable jobs stay blocked.
- The reconciler releases an aged (15 minutes) unconfirmed completion when the remote row is claimable, clears the fallback barrier and marks the record ready-to-claim; only an unknown fallback or a recent barrier stays pending.
- The completion store gains `clearUnconfirmed` so one fallback barrier can be released without touching completion records or other resets.
- Verification: 122 files / 995 tests, including transient-retry, already-completed, claimable-recovery, force-run and barrier-clear coverage.

---

# Part 71 — Market data provenance, decrypt requirement and claimable barrier release (2.0.9-salta)

Root causes and fixes recorded from real user logs (`B.log`, `C.log`, `A.log`) and a raw `loadout.json` capture.

## Market data provenance (HOME never refreshing)

- `V2_MARKET_CACHE_UPDATED` / `V2_MARKET_CACHE` now carry `source: jobs | options | lots`. A merged snapshot alone cannot prove the job list is fresh because options/lots responses reuse the previously cached jobs.
- `AutoJobsCoordinator.applyMarketCacheSnapshot` always refreshes the market cache view, but only a `jobs` observation replaces the Auto Jobs job list, `resetAt` and `updatedAt`.
- `mergeAutoJobsSnapshot` keeps a previously known `resetAt` when a successful payload omits `nextJobsResetAt`.
- When no market needs a refresh, the coordinator logs each market's reset state, `updatedAt` and age at debug level, so a starved market is diagnosable from an exported log.
- Rationale: the Overview credits poll (`market.options` every 60 s) used to bump HOME's `updatedAt`, so the scheduler treated HOME as freshly synced and never fetched its jobs.

## Decrypt requirement derivation

- `JobExecutionService` no longer uses `analysis.decryptPower` as `requiredPower`. With `canDecrypt: false`, `decryptPower` is the **current** power; the real requirement is strictly greater.
- The planning floor is now `max(1, floor(decryptPower) + 1)`; `null` becomes 1 instead of 0 so the optimizer is not disabled.
- Traces record `observedDecryptPower` vs `requiredPower`, and `Decrypt loadout ready` records `requirementSource: derived-from-current`.
- Verified against the game: `resources.softwarePower` gives `5CRYPt0L 09` `computedPower: 36` (our floor formula agrees), and `Lyapun AA8` on the failing hardware computes 20.697 → 20. With the new floor the same inventory reaches 33.

## Completion barrier release

- Auto Finish releases claimable completion barriers on every run, not only on an explicit force retry.
- Safety boundaries kept: only records written by the explicit `unconfirmed` path are released; legacy `unknown` records are not backfilled; reset identities must match exactly; a failed Job State write or a non-unconfirmed record keeps the Completion Store barrier.
- A fresh `alreadyTaken && canComplete` row is positive evidence that the reward is still unclaimed, so it can release a timed-out Complete.

## Loadout diagnostics and selection

- `abilityPowerDetails()` is the single power evaluator and exposes `rawPower`; `LoadoutPlan` carries `rawPower`, `ratio` and `bottleneck`.
- When no plan is feasible, the optimizer reports the true maximum power (`bestAvailablePower`) and `shortfall` instead of keeping the current hardware.
- The runtime fingerprint now covers software abilities/consuming and all hardware specs, so same-id definition changes invalidate cached plans.
- The job tag view is derived by `jobTagView()` and `normalizeJobStatus()`; `ready` / `ready to claim` / `claim pending` collapse into one green `claimable` tag, `completed` maps to `done`, and `invalid`/`unsupported` map to `skipped`. A real failure keeps its primary tag plus a green claimable secondary tag.
- Decrypt loadouts pass `maximize: true`; when the real requirement is unknown (failed analysis), the optimizer selects the strongest attainable plan instead of keeping hardware that merely satisfies the derived +1 floor. A raw `loadout.json` check: `requiredPower=1` keeps 23 without maximize and reaches 33 with it.
- Market cache pushes without a `source` (pre-313 content script) no longer advance jobs freshness and warn once. Every non-manual cycle logs a per-market selection (`state`/`ageMs`/`due`/`forced`/`selected`), and `auto-jobs.status` exposes it. A stale-jobs watchdog forces a market whose last jobs observation exceeds `max(2×TTL, min(interval, 10 min))` while other markets keep the cycle alive; the interval alarm still decides when a cycle runs. `useJobs` applies only newer snapshots.

## Verification

- `npm run typecheck`, `npm run lint`, `npm run build`.
- `npm test`: 122 files / 1024 tests, including new coverage for options-vs-jobs freshness, reset preservation, decrypt requirement derivation, non-force barrier release, legacy/null-reset safety, tag matrix, infeasible true maximum and same-id definition invalidation.

---

# Part 72 — Target access preflight, route access recovery and requirement modes (2.0.10-salta)

- Preflight now performs a read-only SAI probe for jobs with a target server (30 s cache). Existing access passes. Without access, a positive defence rate requires an owned HACK plan that can actually reach that rate; otherwise the job is skipped before `take`. Probe failures do not block.
- Route failures that look hack/access-related now ensure target access directly (which applies a HACK loadout and hacks) and retry the route once. After the endpoint change the target access/login is ensured again.
- HACK loadout recovery also recognizes `sai-hack-not-available` and hack/access text, not only `sai-no-hack-software` / `sai-hack-impossible`.
- `maximize` was replaced by a requirement mode: `none` (keep current), `known` (hard threshold), `unknown` (strongest attainable). Decrypt passes the observed current power and `unknown` instead of `current + 1`; HACK uses `known` when a defence rate exists, otherwise `unknown`.
- Verification: 122 files / 1024 tests, including new preflight access-block/allow/probe-failure cases, route access recovery, `sai-hack-not-available`, unknown-requirement planning and empty-defence-rate planning.

---

# Part 73 — Automation timeout classification and ICE Wall recovery (2.0.10-salta.316)

- **Completion barrier:** `lifecycleStatusForFailure()` no longer persists pre-Complete timeouts as `unknown`. Only a Complete-stage timeout or an explicit `unconfirmed` result may create the durable completion barrier. Decrypt/minigame timeouts stay `waiting-minigame`; route timeouts stay `blocked`; take timeouts stay retryable. This prevents a failed minigame from skipping the job until the next market reset.
- **Minigame sessions:** `solveMinigame()` now waits briefly for a background auto-solver session to finish instead of returning a misleading "another minigame run is already active" immediately. Solver attempts have a hard deadline, and `solveSimpleDecrypt` / `solveConfigHack` / `solveIceWall` receive that deadline. A bridge-level solve error explicitly cancels the main-world session.
- **ICE Wall:** the round counter is parsed more defensively; one completed layer is no longer treated as success when the total is unknown. The solver fails closed with `ICE Wall incomplete (N/?)` instead of leaving the minigame open.
- **Auto Expedition:** `containerOpenedAt` is mapped and already-collected expeditions are excluded from ready payments; `Expedition already fully collected` is treated as paid instead of a blocking failure. The credit floor is checked at cycle start as well as before launch. User cancellation, configure failure, price-cap rejection, no available mercenary, and generic launch failure now disable Auto Expedition.
- **Job tag:** a non-claimable `unknown` tag now explains that the previous completion result was unconfirmed.
- **Verification:** typecheck, lint, build and Vitest (122 files / 1028 tests) pass at build `2.0.10-salta.316`.

---

# Part 74 — Safe game-tab reload for stuck minigames (2.0.10-salta.317)

- **Stuck detection:** the ICE Wall solver detects the `EmptyStage` “Awaiting secure channel” state for 10 seconds and the missing `WallBoard` state for 20 seconds. Simple decrypt reports a missing decrypt button after 10 seconds; Terminal Hack reports missing fields after 15 seconds. Detections are posted as `V2_MINIGAME_STUCK` and forwarded by the content script.
- **Reload coordinator:** background `PageReloadCoordinator` is enabled by default for automation runs. It only reloads when Auto Jobs or Auto Finish is running, Helper Mode is off, the tab is a cor3 tab, and the ten-minute window has fewer than two attempts. It cancels the active Auto Jobs/Finish work, persists a reload marker, and reloads via `chrome.tabs.reload`.
- **Resume:** after the reloaded page reports readiness, the stale Auto Jobs snapshot is discarded and a full `reload-ready` refresh is requested. If only Auto Finish is enabled, it runs with `forceRefresh: true`. Other automation requests fail transiently during the reload and are retried by their readiness/alarm paths.
- **Automatic auth recovery:** `game.readiness ready` now reloads auth/settings/network in the UI, so the header no longer stays on “needs refresh” after a page reload.
- **Force semantics:** `AutoJobsCoordinator.ensureInfo()` gained a `forceAll` path that ignores per-market TTL and the minimum refresh interval; it is used by reload recovery. Manual runs keep their existing full-refresh semantics, while ordinary scheduled/ready runs keep the TTL.
- **Auto Finish result contract:** `runExclusive()` now returns the network queue result directly. This removes the false `Auto Finish returned no result` warning after a successful retry/force run.
- **Verification:** typecheck, lint, build and Vitest (123 files / 1033 tests) pass at build `2.0.10-salta.317`.

---

# Part 75 — Valuable seller maintenance panel and force operation (2.0.10-salta.324)

- **Maintenance data:** `MaintenanceState` already had `active` / `endsAt` / `timeUntil`; the valuable panel now exposes active/upcoming rows through `valuable.maintenance`. Active rows are display-only; only upcoming rows are selectable.
- **Maintenance events:** `GameSocketHub` now normalizes `network-map` / `sai` `maintenance` events into a `V2_MAINTENANCE_STARTED` notice. Background messaging records the server in `MaintenanceMonitor`, which the force loop uses to stop immediately. A map refresh remains the fallback.
- **Force operation:** `ValuableSellerService.forceMaintenance` follows v1 (furthest-first, SEARCH loadout, 50 attempts, 15 s window, maintenance event/map stop, `sai-access-denied` recovery). It adds download acceleration (one valuable file per attempt; log search/download every fifth attempt) as requested.
- **Async/coordinator:** `valuable.forceMaintenance` starts and returns immediately; progress is followed through `valuable.progress`. The run uses `networkOps`. A successful `valuable.sell` with selected upcoming servers starts the force run automatically.
- **UI:** below Status and report, a collapsible "Server status & maintenance" subsection with a persisted feature switch, selectable upcoming servers, countdowns, refresh/select-all, force/cancel controls, and a warning that forcing makes servers unavailable.
- **Settings/report:** added `valuableForceMaintenanceEnabled` (default false), `forcedServers`, `lastForceAt` and force-download stats.
- **Tests:** force ordering/event stop/downloads/attempt cap/cancel, maintenance monitor, maintenance list helpers, and bridge contract entries.
- **Verification:** typecheck, lint, build and Vitest (124 files / 1032 tests) pass at build `2.0.10-salta.324`.

---

# Part 76 — Shared panel shell and drag-to-reorder (2.0.10-salta.325)

- **Shared shell:** new `PanelCard` / `PanelHeader` (`src/ui/components/PanelCard.tsx`) own the page-card header, body and collapse state. `GameSection` and `AutomationCard` became thin wrappers, so Game/Progress/Settings/Developer/Automation pages kept their existing props. Overview's Extension Status, Credits, Market jobs and Timers now use the same header; Credits is a real `h2` title.
- **Reordering:** `SortablePanelGroup` wraps the top-level cards of every page and uses `sortablejs@1.15.7` with a `.v2-drag-handle` grip. Only the grip starts a drag; the title still collapses/expands. Order is persisted once per drop. `PanelDragHandle` also supports `ArrowUp`/`ArrowDown` and announces the new position through an `aria-live` status.
- **Persistence:** `panelOrderState` (`Record<pageKey, string[]>`, default `{}`) stores per-page order. `mergePanelOrder` keeps saved positions, appends new panels, ignores removed ids and tolerates conditional cards (Market jobs, Timers). `useSettings` exposes `panelOrder`, `reorderPanels` and `resetPanelOrder`.
- **Reset:** Settings → Basic settings → Settings backup adds a two-click "Reset panel order" action that only clears `panelOrderState`.
- **Docs:** design and library-choice rationale in `docs/architecture/cor3-helper-2.0-panel-layout-design.md`.
- **Verification:** typecheck, lint, build and Vitest (125 files / 1039 tests) pass at build `2.0.10-salta.325`.

---

# Part 77 — Mercenary expedition mystery egg (2.0.10-salta.328)

- **Payout capture:** `open.container` responses are kept instead of discarded. `ExpeditionService.payout()` returns per-expedition `riskScore`, `outcome`, `completedAt` and normalized `containerData` loot. The latest payout is stored under `auto-expedition-payout` for diagnostics but never rendered.
- **Mapping:** `mapExpedition()` now reads `outcome`, `completedAt` and flat/nested loot slots; `get.archived` `{ items }` wrappers are unwrapped.
- **Egg condition:** `isMysteryEggPayout()` requires final risk >= 95, exactly two pool items (`Artificial milk`, `CCS "Kaloshi" Utility boots`, `Old Abibas beanie`), and no explicit non-full outcome.
- **Trigger:** automatic payment matching the condition persists `auto-expedition-egg`, disables Auto Expedition, and publishes `expeditions.auto.done`. The state is cleared on the next launch.
- **UI:** Auto Expedition card auto-expands once and renders a card-local animated banner with “我从地狱里回来了！”. Archived expeditions are moved out of the active list into a collapsed History section after the auto-pay option.
- **Settings:** `mysteryEggEnabled` (default false) appears after Developer tools in Basic settings.
- **Verification:** typecheck, lint, build and Vitest (127 files / 1056 tests) pass at build `2.0.10-salta.328`.

---

# Part 78 — Settings backup actions layout (2.0.10-salta.329)

- Export / Import / Reset settings are compact and share one row.
- Reset panel order moved below its own divider.
- Removed the redundant Developer jump button from Settings → Basic settings; the Developer tab remains in the main navigation.
- Verification: typecheck, lint, build and Vitest (127 files / 1056 tests) pass at build `2.0.10-salta.329`.

---

# Part 79 — Easter egg setting label (2.0.10-salta.330)

- Settings → Basic settings now labels the toggle simply as “彩蛋” / “Easter egg”.
- Removed the explanatory description under the label.
- Verification: typecheck, lint, build and Vitest (127 files / 1056 tests) pass at build `2.0.10-salta.330`.

---

# Part 80 — Merge of the v2-dev feature line (2.0.10-salta.331)

- **Merge:** `v2-dev` (`3854686`, valuable maintenance / sortable panels / mystery egg) is merged into `v2` (`18bf964`, automation recovery fixes). Both lines had diverged from `236d826` with one commit each, so every conflict was resolved as a union instead of choosing a side.
- **Expedition payout:** `ExpeditionService.payout()` keeps the per-expedition payout record and the "already fully collected counts as paid" rule. An already-collected row is recorded with `opened: true`, empty loot and no error, so it does not block later cycles or feed the mystery egg.
- **Expedition model:** `ActiveExpedition` carries both `containerOpenedAt` (payment gating) and `completedAt` / `outcome` / `loot` (history and egg detection); the portal schema, raw contract and view models agree.
- **Readiness and maintenance events:** background messaging handles both `V2_MINIGAME_STUCK` (page reload coordinator) and `V2_MAINTENANCE_STARTED` (valuable maintenance monitor); the content script forwards both.
- **Version:** build counter takes the higher `v2-dev` value (330) and increments for this merge batch, so the merged artifact is `2.0.10-salta.331`.
- **Verification:** typecheck, lint, build and Vitest (128 files / 1065 tests) pass at build `2.0.10-salta.331`.

---

# Part 81 — Overview alignment, fold headers and the credit floor (2.0.10-salta.332)

- **Overview credits:** the Credits panel body is left-aligned instead of right-aligned.
- **Fold headers:** `Fold` headers now render the chevron, the title and the `InfoTip` in one row, so the info button sits next to the section title instead of being pushed to the far edge. The row keeps the shared background; the whole title remains the toggle target.
- **Expedition dividers:** the dashed divider above "Auto pay and send rewards to mailbox" moved below it, so the divider separates auto-pay from "History" as intended.
- **Credit floor:** `mercMinCredits` is now a post-payment floor. A run starts only when `credits - total cost >= mercMinCredits` (`expeditionCreditBudget` in `src/application/expeditions/credits.ts`). The estimated candidate cost is checked before the preparation window and the configured cost is checked again before launch; a blocked run disables Auto Expedition with the credits, cost, threshold and remaining balance in the diagnostic. A credit read failure postpones the launch instead of guessing. The settings description explains the subtraction rule.
- **Verification:** typecheck, lint, build and Vitest (129 files / 1070 tests) pass at build `2.0.10-salta.332`.

---

# Part 82 — Toolbar menu, Founders Portal link and a full-row fold header (2.0.10-salta.333)

- **Toolbar context menu:** `registerActionMenu()` (`src/contexts/background/action-menu.ts`) adds an `action`-context item under Chrome's built-in "Open in side panel". It opens or focuses the detached workspace through `openStandaloneWindow()`, which the popup's own button now shares. The item is recreated on install/startup and after any settings write (import/reset included), so its title follows `uiLanguage` (`在独立窗口中打开` / `Open in a separate window`). The manifest gained the `contextMenus` permission.
- **Related links:** a third entry, Founders Portal (`https://community.cor3.gg/`, Chinese label `官方创始人门户`), sits after the Fragmentary Order website.
- **Fold headers:** the empty part of an Auto Expedition fold header is a sibling click target again, so the whole row toggles. The title button, the info button and its modal stay independent elements, so clicking the info button (or the modal backdrop) cannot collapse the section.
- **Verification:** typecheck, lint, build and Vitest (130 files / 1078 tests) pass at build `2.0.10-salta.333`.

---

# Part 83 — Release 2.0.11-salta

- **Version:** `package.json` `2.0.11`; release artifact `2.0.11-salta`; local build identity `2.0.11-salta.333`.
- **Automation recovery:** stuck minigame rooms (decrypt / ICE WALL / terminal hack) reload the game tab at most twice per ten minutes and resume with a full Auto Jobs refresh; pre-Complete timeouts stay retryable while only Complete-stage uncertainty keeps the completion barrier. Auto Finish's `runExclusive()` result contract is fixed.
- **Auto Expedition:** already-collected containers count as paid, the credit floor now applies after the run cost, and cancellation/configure/price/no-mercenary/launch failures disable the automation instead of looping.
- **v2-dev merge:** valuable-seller maintenance and force run, sortable page cards with a shared panel shell, expedition payout history and the mystery egg.
- **UI:** left-aligned Overview credits, expedition fold headers with the info button next to the title and a full-row click target, the reordered divider, and the Founders Portal link.
- **Toolbar:** an `action` context menu item under the built-in side panel entry opens the detached workspace and follows the UI language.
- **Verification:** typecheck, lint, build and Vitest (130 files / 1078 tests) pass at build `2.0.11-salta.333`.

---

# Part 84 — Unreachable job targets and a retained debug log (2.0.11-salta.334)

- **Preflight reachability:** `JobPreflight.preflight()` no longer ignores every non-maintenance target error. On a fresh map (`capturedAt` within 60 s) a job is skipped when its target is missing from the map, is reported as undiscovered, or has no route from the current endpoint or home. Maintenance still returns its retryable error. A stale map or a failed refresh keeps the old permissive behaviour so `GAME_MAP_FAILED` snapshots cannot reject valid jobs.
- **Target resolution:** the job id stays authoritative, but when the map does not know it the server name resolves the target instead, so an outdated row is not reported as unreachable. The decision is logged with `inMap`/`discovered`/`accessible`/`reachableNow`/route results.
- **Taken jobs:** `JobExecutionService` re-runs the preflight for jobs taken earlier (not claimable) before spending an attempt, so an impossible target becomes a skip instead of an endless retry loop. The block message avoids maintenance/lock wording, so `classifyJobFailure` reports `skipped` rather than `retry`.
- **Map fields:** v1 parity for `isDiscovered`/`isAccessible` in the map contract, `NetworkServer` and the persisted snapshot.
- **Log retention:** the background ring buffer grew from 500 to 6000 entries with a 4 MB byte budget and a 1.5 s persist debounce; per-run automation logs now persist to `chrome.storage.session` (`v2.runLogs`, six newest runs) so a service-worker restart no longer erases the run log; `devtools.logs` accepts up to 6000 lines and `automation.logs` up to 2000; Developer → Export writes the whole retained buffer instead of the 300 rendered lines.
- **Verification:** typecheck, lint, build and Vitest (130 files / 1091 tests) pass at build `2.0.11-salta.334`.

---

# Part 85 — Release 2.0.12-salta

- **Version:** `package.json` `2.0.12`; release artifact `2.0.12-salta`; local build identity `2.0.12-salta.334`.
- **Content:** no code changes since 2.0.11-salta; this build carries Parts 81–84 (UI polish, toolbar window menu, credit floor, unreachable-target preflight gate and the larger retained debug log).
- **Packaging:** draft release only; the tag is created when the release is published.
- **Verification:** typecheck, lint, build and Vitest (130 files / 1091 tests) pass at build `2.0.12-salta.334`.

---

# Part 86 — Force maintenance restored to v1 parity (2.0.12-salta.336)

- **Traffic:** the force loop no longer forces a `get.map` refresh every three attempts or at start; it reads the cached snapshot and only refreshes for `sai-access-denied` recovery, like v1. This was the main source of "too many requests" during a force run.
- **No downloads:** the v2 "one valuable file per attempt, one log per five attempts" behaviour and the `includeDownloads` option were removed. The force run only pushes servers toward maintenance; the API still accepts the old field from older panels and ignores it.
- **Pacing:** v1-style human delay of 1000-1500 ms replaces the fixed 1.2 s pause.
- **Rate-limit special case:** `sai file.search-valuable` requests from the force loop carry `bypassRateLimitCooldown`, so the hub keeps sending them (250 ms throttle) while other commands wait out the game cooldown, and their rate-limit responses do not escalate the global cooldown. Other features are unchanged.
- **Routing:** the last reached endpoint is reused between targets to avoid a redundant `set.endpoint`.
- **Diagnostics:** per-attempt debug traces (duration, result, rate-limit flag), per-server start/finish/warn lines and a run summary now go to the debug log and the visible run log.
- **Verification:** typecheck, lint, build and Vitest (130 files / 1093 tests) pass at build `2.0.12-salta.336`.

---

# Part 87 — Release 2.0.13-salta

- **Version:** `package.json` `2.0.13`; release artifact `2.0.13-salta`; local build identity `2.0.13-salta.336`.
- **Force maintenance:** restored to v1 parity. The loop reads the cached map and only refreshes for `sai-access-denied` recovery, no longer downloads valuables, reuses the reached endpoint between targets, and paces attempts at 1000-1500 ms.
- **Rate-limit special case:** force searches bypass the shared game cooldown (still the 250 ms send throttle) and do not escalate the global cooldown used by other automations.
- **Diagnostics:** per-attempt traces plus per-server and run summaries now reach both the debug log and the visible run log.
- **Carried from 2.0.12:** unreachable-target preflight gate, larger retained logs and persisted run logs, UI alignment and toolbar window menu.
- **Packaging:** draft release only; the tag is created when the release is published.
- **Verification:** typecheck, lint, build and Vitest (130 files / 1093 tests) pass at build `2.0.13-salta.336`.

---

# Part 88 — Expired expedition loot, Data Upload priming and status labels (2.0.13-salta.337)

- **Expired expedition loot (user log A/B):** `openContainer` rows that answer `Loot has expired`, `already fully collected`, `container not found` or `no loot` are now reported as `terminal` instead of failed. `ExpeditionPayoutResult` gained `terminal`, and the launch gate uses `ready > opened + terminal`. Before this, four expired archived rows kept `ready=4, opened=0` and Auto Expedition retried every 60 seconds for ~45 minutes without launching; the UI showed the generic "Data fetch failed" label. Real connection failures still block and retry.
- **Data Upload (user log B):** `uploadFile` now loads the server file list (`sai get.files`) before `file.upload`, matching v1. Without the priming the game answered `sai-files-not-available` and the job kept retrying forever. The read is best-effort; a failed list still attempts the upload.
- **Status labels (user log C):** the Overview extension-status summary now maps `market-not-reachable` / `MARKET_FETCH_FAILED` to "Market data fetch failed" instead of the generic "Data fetch failed". The underlying failures were transient market fetches that already used the Complete retry and market retry queue; no logic change was needed.
- **Verification:** typecheck, lint, build and Vitest (130 files / 1097 tests) pass at build `2.0.13-salta.337`.

---

# Part 89 — Expedition slot ownership and collection dedupe (2.0.13-salta.338)

- **Slot ownership:** the game keeps a completed-but-unclaimed expedition in its single slot until the container is collected. `occupiesExpeditionSlot()` now treats any `active` row with `containerOpenedAt === null` (including COMPLETED) as occupied, while archived ready rows and FAILED/EXPIRED rows stay non-blocking. Both the cycle gate and the pre-launch re-check use it; before this the helper launched into `Maximum 1 active expedition allowed` whenever auto-pay was off.
- **Transient launch rejection:** `Maximum N active expedition allowed` is now a 1-minute wait (`AUTO_EXPEDITION_SLOT_BUSY_RETRY_MS`) instead of `disable`. Only configuration/capability failures still disable Auto Expedition.
- **Collection dedupe:** successfully opened rows are recorded in `auto-expedition-opened` for 6 hours and passed to `payout()` as `skipIds`, so a row whose `containerOpenedAt` never updates (the game answers OK anyway) is not re-opened every cycle and no longer triggers a mailbox claim each time.
- **Tests:** new domain coverage for slot ownership and service coverage for the skip set.
- **Verification:** typecheck, lint, build and Vitest (131 files / 1102 tests) pass at build `2.0.13-salta.338`.

---

# Part 90 — Release 2.0.14-salta

- **Version:** `package.json` `2.0.14`; release artifact `2.0.14-salta`; local build identity `2.0.14-salta.338`.
- **Expedition rewards:** expired or already-consumed loot is terminal, so old archived rows no longer postpone every launch (log A/B).
- **Expedition slot:** a completed-but-unclaimed expedition keeps the game's slot; the launch gate now waits for it, and `Maximum N active expedition allowed` retries after one minute instead of disabling Auto Expedition (log C).
- **Collection dedupe:** opened rows are remembered for six hours, so a row whose `containerOpenedAt` never updates is not re-opened every cycle (nor triggers a mailbox claim each time).
- **Data Upload:** the server file list is primed with `sai get.files` before `file.upload`, fixing `sai-files-not-available`.
- **Status label:** market fetch failures show "Market data fetch failed" instead of the generic label.
- **Packaging:** draft release only; the tag is created when the release is published.
- **Verification:** typecheck, lint, build and Vitest (131 files / 1102 tests) pass at build `2.0.14-salta.338`.

---

# Part 91 — Expedition and drone history panels (2.0.14-salta.339)

- **Mercenary loot:** each history card shows the expedition's collected loot as compact chips (image, name, quantity, tier) when the overview provides it.
- **Scrollable history:** both history lists use a fixed 260px scroll area matching the inventory item list, so long archives no longer stretch the card.
- **Drone history:** the drone tab gained a History fold backed by `get.archived`. The mapping now keeps outcome, location, final risk, damage dealt, completion time and loot items (v1 parity); the persisted drone cache and portal schema were extended to match.
- **Verification:** typecheck, lint, build and Vitest (131 files / 1103 tests) pass at build `2.0.14-salta.339`.

---

# Part 92 — Loadout max power by default and auto-job maximize (2.0.14-salta.340)

- **Manual Loadout page:** a zero power requirement now means "max power" (v1 parity); a positive value still means "meet this requirement and keep the current hardware when it is sufficient". The weakest button keeps its min-power semantics.
- **Auto HACK / DECRYPT:** both automatic loadouts pass `maximize: true`. Consecutive jobs of the same kind therefore reuse the strongest hardware instead of swapping between a requirement-only plan and the next job's plan. HACK still uses the known defence rate for `feasible`.
- **Separate ranking flag:** `maximize` was reintroduced as an optimizer flag independent of `requirement`. `requirement` decides feasibility; `maximize` ranks the highest power first. This avoids overloading `unknown` (which makes every plan feasible).
- **Evidence:** `1.log` reproduces Porter-triX lr8 at 14 with I-Partner/Force Recon and 20 with UNO/Force Industry; A/Bver 410 gives 19/14 on the same hardware. The `resources.softwarePower` sample (ratio 0.9315068493, computedPower 36) still matches the formula.
- **Cache and UI:** plan/capability cache keys include `maximize`; the Loadout page shows `Power N (max)` for a zero requirement.
- **Scope:** SEARCH stays "keep current when sufficient"; no static combination table or offline tool was added.
- **Verification:** typecheck, lint, build and Vitest (132 files / 1112 tests) pass at build `2.0.14-salta.340`.

---

# Part 93 — Terminal Hack recovery, expedition decision UX and server-target tags (2.0.14-salta.341)

- **Terminal Hack log parsing:** the solver no longer regex-matches one fixed `Input:/Result:` shape. `config-hack.ts` reads the older one-line form, the newer `> guess` + `Mismatched` prompt form, split lines, slash separators and the echoed input line, using only innermost log entries so an attempt is not counted twice. It waits for an attempt newer than the submitted one, so an old log line cannot satisfy the next wait.
- **Attempt-aware solving:** the new solver picks the move that wins the most remaining targets within the game's attempt limit (normally 6) instead of only minimizing worst-case guesses. It uses the game's `Attempts: N` / `attempts left == N` when present. Submission now spaces repeated arrow presses like v1, waits longer for each field update and verifies the full combo before Enter.
- **Background tabs:** response waiting uses a `MutationObserver` on the log plus a timer fallback. Background tabs still throttle timers/rAF; the solver is less timer-dependent, but a foreground tab remains the reliable setup. An optional "focus the game tab for minigames" setting is left as a follow-up rather than silently stealing focus.
- **Drone decisions:** `drone.view` now carries the pending `DroneMissionEvent`; `drone.resolve` exposes the option response. The drone tab gained a Pending decision panel, and both mercenary and drone options mark the option the current auto policy/score would choose.
- **Drone event fetch:** `getEvent` previously only returned the cached socket push, so events could stay invisible until the game's drone panel was opened. It now asks the game for `get.event` when the cache is empty, and empty replies are not cached as decisions.
- **Auto-disable notice:** `Auto Expedition` records `{ at, reason }` when it turns itself off, persists it under `auto-expedition-disable-notice`, and shows a small dismissible banner under the mercenary toggle. Enabling the automation, manually disabling it or closing the banner clears the notice.
- **Server target missing:** an explicit `job/file/log/IP not found` Complete result is a business rejection, not an unconfirmed completion. It no longer creates an Unknown/`完成未确认` barrier or retries; the job is `failed` with reason `server-state`, and the UI shows the amber `服务端目标缺失` tag with an explanation.
- **Verification:** typecheck, lint, build and Vitest (133 files / 1126 tests) pass at build `2.0.14-salta.341`.

---

# Part 94 — 24-hour timestamps and the drone unknown-action fix (2.0.14-salta.342)

- **24-hour timestamps:** all log and UI date/time formatting now goes through `kernel/time-format.ts` (`formatClock`, `formatTime`, `formatDateTime`). The previous `toLocaleTimeString()` / `toLocaleString()` calls followed the browser locale and could render 上午/下午 in Chinese; logs, the live log viewer, DevTools exports, daily schedule messages, expedition history and overview dates now use explicit 24-hour local time.
- **Drone `unknown-action`:** the active `drone-missions:get.event` request introduced in the previous batch is not a valid game action. The game rejected it with the `Something went wrong — unknown-action` toast. The request is removed; the pending event remains push-only (`drone-missions` action `event`) and is additionally mapped from the `get.options` payload (`event`, `events`, `decision`, or `activeMission.event`) when present. `DroneService.latestEvent()` falls back to that view event, so Auto Drone and the UI still see decisions without a synthetic request.
- **Diagnostics:** the socket hub now records game `error` frames with the pending request names (`ws: Game error frame`), so a future `unknown-action` can be traced to the exact bridge request.
- **Verification:** typecheck, lint, build and Vitest (134 files / 1129 tests) pass at build `2.0.14-salta.342`.

---

# Part 95 — Release notes in the update check (2.0.14-salta.343)

- **Release notes fetch:** the GitHub latest-release response already contains `body`; `UpdateChecker` now keeps it as `releaseNotes` (trimmed, capped at 20,000 characters) and stores it in the update cache. Empty bodies are omitted, so old cache entries stay valid.
- **UI:** when notes are available, the Updates section shows `更新内容：点击查看` / `Release notes: view` next to the release-page link. Clicking opens a native `<dialog>` with the raw release notes in a scrollable, pre-wrapped block; the close button, Escape/backdrop close and 24-hour formatting are handled by the existing UI conventions.
- **Compatibility:** `releaseNotes` is optional/nullable in both the success and cached-result contracts, so pre-343 cache entries parse unchanged. If the latest check fails, notes from `lastSuccess` are still shown.
- **Verification:** typecheck, lint, build and Vitest (134 files / 1132 tests) pass at build `2.0.14-salta.343`.

---

# Part 96 — Release 2.0.15-salta

- **Version:** `package.json` `2.0.15`; release artifact `2.0.15-salta`; local build identity `2.0.15-salta.344`.
- **Loadout:** zero requirement means max power on the Loadout page; automatic HACK and DECRYPT jobs reuse the strongest plan (`maximize` ranking) instead of keeping requirement-only hardware.
- **Terminal Hack:** log parsing now accepts the newer prompt/echo formats, waits for a newer attempt instead of reusing stale lines, paces repeated key presses like v1 and solves within the game's attempt limit.
- **Expeditions:** mercenary and drone decisions mark the option auto-selection will use; the drone tab gained a pending-decision panel; Auto Expedition records a dismissible disable notice with time and reason.
- **Jobs:** explicit missing target/job/file/log/IP Complete results are business rejections, not completion-unknown barriers, and render the server-error tag.
- **Drone/network:** removed the unsupported `drone-missions:get.event` request that produced the game's `unknown-action` toast; events come from pushes and `get.options`, and game error frames record the pending request names.
- **UI:** all timestamps use 24-hour local time; the update check shows a `更新内容：点击查看` link backed by the GitHub release body and a scrollable dialog.
- **Packaging:** draft release only; the tag is created when the release is published.
- **Verification:** typecheck, lint, build and Vitest (134 files / 1132 tests) pass at build `2.0.15-salta.344`.

---

# Part 97 — Auto Expedition pause, backoff and adaptive refresh (2.0.15-salta.345)

- **Pause instead of disable:** a temporary lack of mercenaries now keeps Auto Expedition enabled. The cycle stores a `pauseNotice` with the reason, next retry and attempt count; the UI shows a compact banner with an X close icon. Closing the banner only hides the hint; it does not resume the automation.
- **Backoff:** waiting for a resting mercenary uses the earliest `restUntil + 5s`; price-cap / estimated-cost / no-candidate pauses retry after 5, 10 and 20 minutes (20-minute cap). Network-only configure/launch failures get three quick retries (30s/60s/2min), then the same long pause; business/config errors and the credit threshold still disable the automation.
- **Scheduled-action gate:** the cycle honours a future `nextActionAt` for `waiting`/`running` states, so a periodic alarm no longer performs a full scan while a retry is already scheduled. Manual run and a pushed expedition decision bypass the gate.
- **Adaptive UI polling:** `usePollingLoop` now uses `expeditionRefreshDelayMs()`: active expedition, pending decision, preparation or an in-flight run refresh at 15s; idle, paused or disabled refresh at 60s (or sooner when the next pause retry is close). The preparation status still polls every second.
- **Verification:** typecheck, lint, build and Vitest (135 files / 1138 tests) pass at local build `2.0.15-salta.345`.

---

# Part 98 — Warehouse expansion auto-renew and tier rules (unreleased)

- **Renewal phases:** `domains/specialists/renewal.ts` derives `active` (`now < expiresAt`), `grace` (`expiresAt <= now < gracePeriodEndAt`) and `expired` from the owned expansion. Only `grace` is renewable; an expired expansion is treated as gone for purchase rules.
- **Tier rules:** while an active/grace expansion exists, lower levels and the current level are disabled as purchases. The current level is renewed from its own card; higher levels remain buyable at their listed price. After expiry all levels are buyable again.
- **Manual renew:** the active card shows `续费` only in grace. Both manual and automatic renewals use the credits-only price, falling back to the same-level offer when the game omits the price on the owned row. Actions keep the two-click confirmation.
- **Auto-renew coordinator:** `StashRenewCoordinator` uses a one-shot alarm. It checks once at `expiresAt + 30s`; if the game has not exposed the grace period yet, it retries every minute up to three times, then backs off 5/10/20 minutes (20-minute cap). A successful renewal reschedules against the new expiry. With no active expansion it watches every 60 minutes.
- **Failure behavior:** failures never turn the switch off by themselves. The coordinator stores a notice with the reason and next retry, clears it after a successful renewal, and the user can dismiss it with the shared X control. Disabling auto-renew clears the notice and alarm.
- **Overview:** when an active/grace expansion (or a renewal notice) exists, the Overview shows a dedicated panel with level, capacity, remaining time, grace window, status, auto-renew switch, next check and manual renew. During grace the panel is highlighted and labelled `立即续费`.
- **Settings:** `autoStashRenewEnabled` defaults to false and participates in Helper Mode snapshots, imports and `hasEnabledAutomation`.
- **Verification:** typecheck, lint, build and Vitest (137 files / 1151 tests) pass at local build `2.0.15-salta.345`.


---

# Part 99 — Expedition decision latency and ICE Wall interruption (unreleased)

- **Expedition lease recovery:** Auto Expedition now releases the lease left by a previous service worker during startup and when re-enabling. If a cycle still finds the lease busy, it schedules a one-minute retry instead of silently waiting for the next 30-minute interval.
- **Decision trigger:** a pending decision no longer waits for the interval alarm. `expeditions.view` (the existing side-panel poll) and socket payloads carrying decisions both call `AutoExpeditionCoordinator.onDecisionsSeen`, which forces one immediate cycle (deduplicated per decision) and honours the stored 30-second manual-response window. The socket hub forwards decisions from any expedition payload, including `get.active` snapshots.
- **ICE Wall timing:** the main-world solver now gives ICE Wall two minutes (three rounds) while keeping 60 seconds for config-hack and simple-decrypt. Server access detects the minigame kind, waits for the window to close, and stops the route instead of navigating away when it remains open.
- **No abandoned rooms:** Auto Finish waits for an unsolved minigame window to close before returning. If it stays open, the job gets a 20-minute `lockExpiresAt`, the queue stops instead of opening the next file, and the deferred retry pass is skipped. `waitForAdvance` now trusts the round counter (not a `TargetPreview` re-render) so a missed click cannot be reported as a completed round.
- **Verification:** typecheck, lint, build and Vitest (138 files / 1160 tests) pass at local build `2.0.15-salta.345`.

---

# Part 100 — Release 2.0.16-salta

- **Version:** `package.json` `2.0.16`; release artifact `2.0.16-salta`; local build identity `2.0.16-salta.346`.
- **Includes:** Warehouse Expansion auto-renew and tier rules (Part 98); Auto Expedition decision latency and ICE Wall interruption fixes (Part 99).
- **Release:** draft with empty notes; the tag is created when the release is published.
- **Verification:** typecheck, lint, build and Vitest (138 files / 1160 tests) pass at build `2.0.16-salta.346`.


---

# Part 101 — Post-release claim and expedition state fixes (2.0.16-salta.346)

- **Claim after a slow decrypt:** `waitForClaimableJob` now routes back to the job's market before every `get.jobs` refresh. A transient `market-not-reachable`, timeout or socket error no longer aborts the 30-second handoff window on the first attempt; it keeps polling until the deadline. `Complete` transient retries and `refreshForCompletion` also route first. A solved minigame that still cannot be confirmed returns `retryAt` after 60 seconds instead of inheriting the 10-minute transient backoff.
- **Expedition state classification:** `isExpeditionLive` is the explicit live-status check (`RUNNING*`, `IN_PROGRESS`, `DECISION_PENDING`). `FAILURE`, `DEATH`, `LOST`, `ABANDONED`, `IDLE` and `UNKNOWN` are treated as finished, not active. Archived rows are promoted only when they are explicitly live, have no `completedAt`, and have no past `endsAt`.
- **UI and automation use the same rules:** `partitionExpeditions` never shows terminal/unknown rows as the active expedition, and the auto-expedition cycle no longer re-adds every non-ready archived row. This removes the phantom "当前远征" state that blocked new launches.
- **Diagnostics:** `expeditions.view` now includes `activeStatuses` and an active-entry detail line with status/outcome/endsAt/completedAt/containerOpenedAt.
- **Minigame priority:** a market-task solver now preempts the background auto-solver tick (`auto` session aborted, then the task starts) instead of waiting 20 seconds and failing with `another minigame run is already active`.
- **Verification:** typecheck, lint, build and Vitest (139 files / 1170 tests) pass at local build `2.0.16-salta.346`.

---

# Part 102 — Release 2.0.17-salta

- **Version:** `package.json` `2.0.17`; release artifact `2.0.17-salta`; local build identity `2.0.17-salta.347`.
- **Includes:** claim-after-decrypt routing/retry, expedition live/terminal status classification, archived promotion guard and minigame solver priority (Part 101).
- **Release:** draft with empty notes; the tag is created when the release is published.
- **Verification:** typecheck, lint, build and Vitest (139 files / 1170 tests) pass at build `2.0.17-salta.347`.


---

# Part 103 — Terminal Hack timing diagnostics and bounded search (2.0.17-salta.347)

- **Attempts semantics:** `Attempts: N` is treated as the remaining count, not the total. The total is derived as `parsed attempts + remaining`; explicit `N / total` lines still use the printed total. The older Input/Result format keeps its printed total.
- **Bounded solver:** `ConfigHackSolver.solve` accepts a per-move deadline and checks it inside the recursive search. When the budget is exhausted it returns the first viable candidate instead of blocking the main world past the minigame deadline. `solveConfigHack` reserves 12 seconds for submit/response and caps each search at 4 seconds.
- **Interaction diagnostics:** the main world posts `V2_MINIGAME_TRACE` lines through the content script into the extension log. Terminal Hack records the detected field sizes/combination count/build time, each submitted combination with solve/submit timings, and each response (or response timeout) with the parsed attempts and log tail. The timeout message also carries solve/submit/wait timings inline.
- **Stuck notice repair:** `V2_MINIGAME_STUCK` and the new `V2_MINIGAME_TRACE` are now accepted by the content-notice schema, so the existing page-reload recovery for stuck minigame rooms is reachable again.
- **Verification:** typecheck, lint, build and Vitest (139 files / 1173 tests) pass at local build `2.0.17-salta.347`.


---

# Part 104 — Terminal Hack planner rewrite and submit-path throttling fix (unreleased)

- **Corrected diagnosis:** the previous investigation attributed the 100-second Terminal Hack failures to combination explosion and a `size²` distance matrix exhausting memory. That does not hold: the game has four fields with three options each, so the model has 81 combinations and the distance matrix is 6,561 bytes. The failure was an exponential planner plus timer-throttled keystrokes plus a session lock that could not heal.
- **Greedy planner:** `ConfigHackSolver` no longer runs a minimax with a per-move deadline. Because the only feedback is the mismatch count, a guess partitions the candidates by Hamming distance, and choosing the guess with the smallest worst-case group solves all 81 answers within five attempts — four is provably impossible, so greedy is worst-case optimal here. A move now costs `81 × candidates` distance lookups and completes well under a millisecond, which removes the need for the 4-second search budget, the memo table and the timeout fallback path.
- **Tie-breaks matter:** ties prefer a guess that is still a candidate, then the smallest sum of squared group sizes, then the lowest index. Dropping the squared-sum tie-break raises the worst case to six attempts; restricting guesses to the remaining candidates leaves three answers unsolved. Both are covered by regression tests.
- **Bounded exact search:** when the player has already spent attempts by hand (`left <= 4`), greedy coverage is worse than optimal play (11/81 versus 19/81 at three attempts left). A node-capped exact search runs only for `left <= 4` with at most 128 candidates, and falls back to greedy when the 20,000-node budget runs out.
- **Model guards:** `TERMINAL_HACK_MODEL` mirrors the fixed 4 × 3 field set and is used only when the log lines do not render; the DOM log stays authoritative. `MAX_CONFIG_HACK_COMBOS` (4096) rejects a corrupt or changed model before allocating a distance matrix, out-of-range mismatch values are ignored instead of emptying the candidate set, and a field line rendered twice in a row is dropped rather than inflating the field count.
- **Submit path throttling:** `submitGuess` no longer spaces keystrokes with 1 ms and 20 ms `setTimeout` delays. Chrome clamps timers in background tabs to about one second, so a single submit could take 20-40 seconds. The submit path now yields with a `MessageChannel` task (not a timer, so not clamped) and waits for the field value to actually change instead of sleeping. Field values are read in one pass and validated against the expected count and the field's option list, so a changed markup fails loudly instead of submitting a wrong combination.
- **Response attribution:** a new attempt only counts when its echoed values match the submitted guess, so a manual guess or a stale echo cannot corrupt the candidate set.
- **Win/lose race:** `waitForNewAttempt` used to return "no response" as soon as the window disappeared, which reported a win as a failure when the game removed the UI before the log could be re-read. A closed window now resolves as `closed`, and a win is claimed when the last observed attempt was ours and matched.
- **Cumulative budget:** `solveConfigHack` runs on one deadline for the whole round instead of restarting a per-attempt search budget, and checks it before every submit. Success returns immediately after a two-second close wait, replacing the ten-second wait that held the session lock.
- **Session fencing:** `MinigameSession` carries an id, `startedAt`, `hardDeadline` and a `revoked` flag. Every DOM operation re-checks liveness, so a revoked run cannot keep driving the page while a new one starts. A run that outlives its hard deadline is revoked and its slot cleared.
- **Request-scoped cancel:** `game.solveMinigame` accepts a `requestId` and `game.cancelMinigame` only aborts the matching run, so a bridge timeout cannot kill the run that replaced it. Cancelling on `{ok: true, solved: false}` remains wrong and is still not done.
- **Auto-solver watchdog and cooldown:** the auto tick records `startedAt` instead of a bare boolean, so a tick parked on an await that never resolves is reset after two minutes. Three consecutive *business* failures (model mismatch, no fitting combination, unreadable response, failed submit) pause Terminal Hack auto-solve for ten minutes; timeouts and closed windows do not count, and changing the settings clears the cooldown.
- **Open items:** `submitGuess` still assumes `fields.length` presses of ArrowLeft land on the first field; on a wrapping focus ring this fails verification and reports a failed submit rather than submitting a wrong combination. `dispatchKey` still emits keydown, keypress and keyup for parity with the previous behaviour; if the game ever handles two of them, a single press would step twice. Both need a manual pass against the live game.
- **Verification:** typecheck, lint and build pass at local build `2.0.17-salta.347`. Vitest reports 139 files / 1189 tests with one failure, `ui/update-check-architecture.test.ts`, which is a pre-existing Windows-only bug (`path.endsWith('/useSettings.ts')` never matches a backslash-joined path) unrelated to this change and green on the Linux CI runner.


---

# Part 105 — Independent in-mission decision switch

- **Setting:** `mercDecisionAutoEnabled` (default false) is a master gate independent of `autoExpeditionEnabled`. Auto decision still requires an effective rule: score mode, or a simple policy other than `off`.
- **Decision-only cycle:** when Auto Expedition is off and the switch is on, `ExpeditionCycle.runDecisionsOnly` polls the expedition overview, follows the existing 30-second manual window, responds with the configured mode/policy, and reschedules itself every 60 seconds. It never pays, launches or claims expeditions.
- **Scheduling:** enabling the switch (or changing mode/policy to an active rule) starts the decision check; disabling it while Auto Expedition is off clears the decision retry alarm. Turning Auto Expedition off with the decision switch on schedules a decision retry instead of stopping decisions. Bootstrap and Helper Mode restore follow the same rules.
- **UI:** the Auto Expedition → In-mission decisions fold gains an `Auto-respond to in-mission decisions` switch that stays usable when Auto Expedition is off, with the InfoTip explaining the independent switch placed next to the option title. Auto countdowns and Auto badges are hidden when the switch is off.
- **Verification:** typecheck, lint, build and Vitest (140 files / 1194 tests) pass at local build `2.0.17-salta.350`.


---

# Part 106 — Independent drone decisions and history rarity tags

- **Drone decision switch:** `droneDecisionAutoEnabled` (default false) mirrors the mercenary switch. When Auto Drone is off but the switch and an effective mode/policy are active, `AutoDroneCoordinator.runDecisionsOnly` resolves pending drone events and reschedules every 60 seconds without repairing or launching missions.
- **Scheduling:** the switch starts or stops the decision-only retry chain, survives Auto Drone being disabled, is restored with Helper Mode, and is started from bootstrap when Auto Drone is off. Normal Auto Drone runs also respect the switch and leave events for manual choice when it is off.
- **UI:** the Drone tab's In-mission decisions fold gains an `Auto-respond to in-mission decisions` switch with the independent-switch InfoTip beside the option title. Auto-choice badges are hidden when the switch is off.
- **History rarity:** drone archived loot now normalizes `tier`, `rarity`, `tierName`, `tierId` and object-shaped tier values, and `LootList` renders the shared `v2-tier` chip plus localized tier name. Both mercenary and drone history now match the Game → Inventory rarity style.
- **Verification:** typecheck, lint, build and Vitest (141 files / 1199 tests) pass at local build `2.0.17-salta.351`.


---

# Part 107 — Drone history rarity fallbacks and default-off decision switches

- **Default off:** `mercDecisionAutoEnabled` and `droneDecisionAutoEnabled` now default to false, including older Helper Mode snapshots that lack the field. Existing users who explicitly enabled them keep their stored value.
- **Drone archive shapes:** archived drone rewards are now read from `loot`, `containerData`, `container`, `rewards` or an `items` wrapper, matching the mercenary archive mapping. Rarity lookup accepts `tier`, `rarity`, `tierName`, `tierId`, object-shaped tiers and nested `itemConfig`/`details` objects.
- **Rendering:** `LootList` uses the shared `v2-tier` chip and localized tier label for both expedition types.
- **Verification:** typecheck, lint, build and Vitest (141 files / 1200 tests) pass at local build `2.0.17-salta.352`.


---

# Part 108 — FAQ page

- **Navigation:** a final `FAQ` / `常见问题` page is appended after the existing tabs. It stays available in Helper Mode.
- **Content:** the questions from `docs/faq.md` are stored in `src/ui/faq-content.ts` with matching English and Chinese text, so the page follows the selected UI language while the Chinese wording stays identical to `docs/faq.md`.
- **Layout:** the search field is at the top, followed by one non-sortable card per question. Search is case-insensitive and matches both question and answer text in either language.
- **Rendering:** answers support the `**bold**` emphasis used by `docs/faq.md` and preserve paragraph whitespace.
- **Verification:** typecheck, lint, build and Vitest (142 files / 1202 tests) pass at local build `2.0.17-salta.353`.


---

# Part 109 — FAQ source moved to docs and feedback question

- **Archived source:** the FAQ source moved from the repository root `QA.md` to `docs/faq.md` so future user-facing documentation stays under `docs/`.
- **New question:** added “我遇到了问题，该如何反馈？” with instructions to include the problem, actions taken, expected behaviour and a log exported from Developer → Automation debug.
- **English copy:** the page still provides an English version of every entry and follows the selected UI language.
- **Verification:** typecheck, lint, build and Vitest (142 files / 1202 tests) pass at local build `2.0.17-salta.354`.


---

# Part 110 — Release 2.0.18-salta

- **Version:** `package.json` `2.0.18`; release artifact `2.0.18-salta`; local build identity `2.0.18-salta.355`.
- **Includes:** independent mercenary and drone in-mission decision switches (default off), drone history rarity fallbacks and unified rarity chips (Parts 105–107), the searchable FAQ page and archived FAQ source with the Firefox-fork question (Parts 108–109).
- **Release:** draft with empty notes; the tag is created when the release is published.
- **Verification:** typecheck, lint, build and Vitest (142 files / 1202 tests) pass at build `2.0.18-salta.355`.
