# cor3-helper 2.0 — Automation State Decisions

- **Status:** Accepted; implementation on `v2` (build `2.2.2-salta.384`)
- **Date:** 2026-12-08
- **Scope:** how the background coordinators persist state, how they dedupe work, and what the UI is allowed to assume about pushed state
- **Rule:** this document records decisions plus the evidence behind them. It does not start a refactor.

---

## 1. Why this document exists

Auto Drone stopped answering in-mission decisions while its logs said it saw them. Three
independent causes, each a convention the project had not written down:

1. The panel read `drone-missions/get.options`; the decision only arrives as a
   `drone-missions/event` **push**. Neither side was wrong on its own, but nothing forced
   them to agree.
2. The dedupe set stored bare `eventId` values forever. The game reuses an `eventId` for
   every occurrence of the same event definition, so the first resolved decision suppressed
   all later ones.
3. `AutomationStateStore.payload` is `z.record(string, unknown)`. Every coordinator re-parsed
   it with hand-written `typeof` guards, so a shape change failed silently.

Each decision below exists to make that class of bug visible earlier.

---

## 2. Decisions

### D-101 — Pushed domain state lives in a `PushSnapshot`, never in a bare field

`infrastructure/game-ws/push-snapshot.ts` stores a value together with its arrival time and
exposes `ageMs()`. The socket hub keeps one per pushed domain (drone event, drone completed,
mail state).

**Consequences**

- A caller can tell "fresh" from "arrived before the reconnect" instead of guessing.
- Degraded paths must say so: the mail `get.state` fallback logs a warning with `cacheAgeMs`.
- A snapshot is not a queue. If a domain needs history, it needs its own store.

### D-102 — The UI must never be the only reader of a push-only value

If a value exists only as a server push, the background handler that serves the panel is
responsible for merging it into the panel payload. `drone.view` merges the pushed decision
into the `get.options` state, and `contexts/drone-event-contract.test.ts` asserts that the
panel and Auto Drone resolve the same `eventId`.

**Consequences**

- `get.options` carrying the decision wins over the push, because that read is live.
- A push read failure must not fail the panel: the view still returns `ok`.
- New push-only features need a contract test of the same shape before they ship.

### D-103 — Dedupe keys are scoped and time-bounded; never a bare id

Every "already handled" record is keyed by the full identity of the thing handled and expires:

| Feature | Key | Window |
|---|---|---|
| Drone decisions | `missionId:eventId` | 15 minutes |
| Expedition decisions | `expeditionId:messageId` | while the decision is tracked |
| Opened expedition containers | expedition id | 6 hours |
| Auto Jobs locks | `marketKey:jobId` | lock TTL + 10 minute retry budget |

**Why**: the game reuses `eventId` across missions. All eight ids observed in one session
shared a single UUIDv7 prefix (`2026-07-06T10:04:18.336Z`), and one id appeared in two
different missions more than two hours apart. A permanent set keyed by that id blocks the
feature forever.

**Consequences**

- A resolved-but-not-cleared decision is retried after the window instead of being lost.
- Legacy bare-id entries do not match scoped keys, so upgrading unblocks stuck features.
- `resolvedEventKeys` is capped (100 entries) so the payload cannot grow without bound.

### D-104 — Coordinator payloads are parsed through a schema

`contracts/automation-state.ts` declares one schema per coordinator payload. Readers use
`safeParse` and fall back to the schema defaults; writers store the same shape.

**Consequences**

- A field rename fails loudly in tests instead of silently disabling a feature.
- Schemas use `.passthrough()` because payloads persist across versions: unknown keys must
  survive a downgrade.
- `job-locks` is the documented exception: its `restore` migrates legacy jobId-only locks,
  which a schema would discard. That path keeps its explicit guards and a comment.

### D-105 — "Transient" is one decision, made once

`application/automation/failure.ts` owns the transport-failure table (`socket`, `tab`,
`bridge`, `timeout`, rate limit). Coordinators and application services call it and add only
their own domain hints.

**Consequences**

- A new transport error is taught once.
- **`auto-job/execution-service.ts` must not use it.** For a `Complete` command, a timeout or
  socket drop is *ambiguous*: the command may have been applied, so it has to become a
  durable completion barrier instead of a retry. Merging the shared classifier broke 16
  tests; the local classifier stays and carries a comment explaining why.

### D-106 — A resolve cannot be verified from the extension

`main-world/index.ts` clears the pushed event as soon as `resolveEvent` succeeds, so reading
it back always reports "no event". Post-resolve verification would be a false signal and was
deliberately not implemented.

**Consequences**

- Correctness relies on D-103's window: if the server ignored the resolve, the same decision
  is retried after the window.
- Do not add a "did it really resolve?" check without a server-side signal to check against.

### D-107 — Lease acquisition is shared; the cycle body is not

`automation/run-guard.ts` owns the lease owner format (`<key>:<uuid>`), the 10 minute TTL and
the release call. The `running` flag and the cycle body stay in each coordinator.

**Why not wrap the body**: it would re-indent every cycle (including `expedition-cycle`'s
~500 lines) for zero behaviour change, producing a diff nobody can review. The repeated
detail worth removing was the lease, not the control flow.

### D-108 — An in-mission `EVENT` keeps the expedition slot

`isExpeditionLive` treats `EVENT` as live. While an in-mission event waits on the player
the expedition has not ended, and both the cycle precheck and the pre-launch recheck decide
"is the slot free?" through `occupiesExpeditionSlot`. Excluding `EVENT` let the automation
start a second preparation while the first expedition was paused on an event.

**Consequences**

- The Active list keeps showing the row during the event instead of moving it to History.
- The precheck no longer relies on the pending decision alone to avoid a second launch.
- A slot check that reads the active room must still confirm an empty answer before launch;
  see `expedition-cycle`'s second read.

### D-109 — Slot occupancy scans `active`, never raw `archived`

`occupyingExpeditions` is the only slot query used by the cycle and the launch recheck. It
scans `overview.active`, because `mapExpeditionOverview` has already promoted a genuinely
live archived row into that list through the explicit whitelist.

**Why the launch used to fail**: its recheck added every archived row that was not ready and
not failed/expired. `ARCHIVED` matches none of the terminal hints, so an old history row
counted as an occupying expedition forever, while the active room stayed empty. The fix
does not ignore history: the mapper still promotes `RUNNING`/`IN_PROGRESS`/`EVENT`/
`DECISION_PENDING` rows from the archive and excludes terminal ones.

**Consequences**

- The cancel log keeps `expeditions` and adds `occupying: [{ id, status, reason }]` so the
  evidence for the decision is visible.
- Do not add a second archived scan in a caller; extend the mapper whitelist or the slot
  reason function instead.

---

## 3. Checklist for new automation state

- [ ] Payload has a schema in `contracts/automation-state.ts`; reader uses `safeParse`
- [ ] Any "already handled" record is keyed by full identity and has a time window
- [ ] Push-only values reach the UI through the handler that serves it, with a contract test
- [ ] Degraded paths (cache fallback, stale push) log the reason and the age
- [ ] Failure classification goes through `isTransientGameFailure` unless the flow is
      ambiguous by nature, in which case the exception is commented in place
