import type { SettingsV1 } from '../../../contracts/storage.js';
import { autoDronePayloadSchema } from '../../../contracts/automation-state.js';
import type { AutomationStateStore } from '../../../infrastructure/storage/automation-state-store.js';
import type { FeatureAvailabilityStore } from '../../../infrastructure/storage/feature-availability-store.js';
import type { DroneAutoService } from '../../../application/drone/auto.js';
import { DRONE_EXPEDITION_PROFILE } from '../../../domains/expeditions/profiles.js';
import type { AutomationLogger, SchedulerPort, SettingsPort } from '../../../application/automation/ports.js';
import { AUTO_DRONE_ALARM, AUTO_DRONE_RETRY_ALARM } from './alarm-ids.js';
import { droneDecisionAutoActive } from '../../../application/drone/decision-settings.js';
import { isTransientGameFailure } from '../../../application/automation/failure.js';
import { acquireAutomationLease } from './run-guard.js';
export interface AutoDroneLast {
    readonly at: number;
    readonly status: string;
    readonly message: string;
}

export interface AutoDroneDeps {
    readonly settings: SettingsPort;
    readonly scheduler: SchedulerPort;
    readonly logger: AutomationLogger;
    readonly clock: { now(): number };
    readonly state: AutomationStateStore;
    readonly droneAuto: Pick<DroneAutoService, 'runOnce'>;
    readonly featureAvailability: FeatureAvailabilityStore;
    readonly runAutoMail: () => Promise<void>;
}

const AUTO_DRONE_ACTIVE_RETRY_MS = 60_000;
const AUTO_DRONE_MAINTENANCE_RETRY_MS = 30 * 60_000;
/**
 * How long a resolved decision key suppresses the same decision.
 *
 * The key is `missionId:eventId`; the window keeps a resolved decision from
 * being sent twice while still letting a decision that never actually cleared
 * on the server be retried. Permanent suppression is what made Auto Drone skip
 * every later occurrence of the same event definition.
 */
const DRONE_EVENT_KEY_TTL_MS = 15 * 60_000;
const DRONE_RESOLVED_EVENT_LIMIT = 100;

interface DroneResolvedEvent {
    readonly key: string;
    readonly at: number;
}

function dronePayloadOf(payload: Readonly<Record<string, unknown>>) {
    const parsed = autoDronePayloadSchema.safeParse(payload);
    return parsed.success ? parsed.data : autoDronePayloadSchema.parse({});
}

/** Resolved decision keys that are still inside the dedupe window. */
function freshResolvedEvents(payload: Readonly<Record<string, unknown>>, now: number): DroneResolvedEvent[] {
    return dronePayloadOf(payload).resolvedEvents.filter((entry) => now - entry.at < DRONE_EVENT_KEY_TTL_MS);
}

function withResolvedEvent(entries: readonly DroneResolvedEvent[], key: string, now: number): DroneResolvedEvent[] {
    const kept = entries.filter((entry) => entry.key !== key);
    return [...kept, { key, at: now }].slice(-DRONE_RESOLVED_EVENT_LIMIT);
}

/**
 * Startup and tab-switch races produce socket/bridge failures before the game
 * data is available. They are not actionable Auto Drone errors; retry them as
 * "waiting" instead of painting the Overview status red.
 */
export function isTransientDroneFailure(code: string, message: string): boolean {
    return isTransientGameFailure(code, message);
}

export class AutoDroneCoordinator {
    private running = false;
    private last: AutoDroneLast | null = null;
    private lastViewAt = 0;

    constructor(private readonly deps: AutoDroneDeps) {}

    isRunning(): boolean {
        return this.running;
    }

    lastRun(): AutoDroneLast | null {
        return this.last;
    }

    markViewSeen(): void {
        this.lastViewAt = Math.max(this.deps.clock.now(), this.last?.at ?? 0);
    }

    lastViewedAt(): number {
        return this.lastViewAt;
    }

    restore(payload: Readonly<Record<string, unknown>>): void {
        const last = dronePayloadOf(payload).last;
        if (!last) return;
        this.last = { at: last.at, status: last.status, message: last.message };
        // A restarted worker should not flash an error from the previous
        // session before the drone panel has a chance to refresh.
        this.lastViewAt = Math.max(this.lastViewAt, last.at);
    }

    async status() {
        const current = await this.deps.settings.get();
        const availability = await this.deps.featureAvailability.get();
        return {
            enabled: current.autoDroneEnabled,
            intervalMinutes: current.autoDroneIntervalMinutes,
            running: this.running,
            available: availability.droneExpedition,
            dataStale: this.lastViewAt === 0 || this.deps.clock.now() - this.lastViewAt > 5 * 60_000,
            last: this.last,
        };
    }

    async enable(intervalMinutes?: number): Promise<SettingsV1> {
        const next = await this.deps.settings.update({
            autoDroneEnabled: true,
            ...(intervalMinutes !== undefined ? { autoDroneIntervalMinutes: intervalMinutes } : {}),
        });
        this.deps.scheduler.create(AUTO_DRONE_ALARM, { periodInMinutes: next.autoDroneIntervalMinutes });
        // Apply the switch immediately instead of waiting for the first alarm period.
        void this.run();
        return next;
    }

    async disable(): Promise<SettingsV1> {
        const next = await this.deps.settings.update({ autoDroneEnabled: false });
        await this.deps.scheduler.clear(AUTO_DRONE_ALARM);
        await this.deps.scheduler.clear(AUTO_DRONE_RETRY_ALARM);
        await this.scheduleDecisionRetryIfActive();
        return next;
    }

    private async scheduleDecisionRetryIfActive(): Promise<void> {
        const current = await this.deps.settings.get();
        if (!current.helperMode && !current.autoDroneEnabled && droneDecisionAutoActive(current)) {
            this.deps.scheduler.create(AUTO_DRONE_RETRY_ALARM, { when: this.deps.clock.now() + AUTO_DRONE_ACTIVE_RETRY_MS });
        }
    }

    /**
     * Event-only cycle used when Auto Drone is off but the independent drone
     * decision switch is on. It never repairs or launches missions.
     */
    async runDecisionsOnly(): Promise<void> {
        if (this.running) return;
        const initial = await this.deps.settings.get();
        if (initial.helperMode || initial.autoDroneEnabled || !droneDecisionAutoActive(initial)) return;
        this.running = true;
        const lease = await acquireAutomationLease(this.deps.state, 'auto-drone');
        if (!lease) {
            this.running = false;
            this.deps.scheduler.create(AUTO_DRONE_RETRY_ALARM, { when: this.deps.clock.now() + AUTO_DRONE_ACTIVE_RETRY_MS });
            this.deps.logger.info('auto-drone', 'Drone decision check skipped: lease held by another worker; retrying shortly');
            return;
        }
        try {
            const current = await this.deps.settings.get();
            if (current.helperMode || current.autoDroneEnabled || !droneDecisionAutoActive(current)) return;
            const storedState = await this.deps.state.get('auto-drone');
            const resolvedEvents = freshResolvedEvents(storedState.payload, this.deps.clock.now());
            const result = await this.deps.droneAuto.runOnce({
                repairEnabled: false,
                repairThreshold: current.droneRepairThreshold,
                repairTarget: current.droneRepairTarget,
                repairOnCharge: false,
                decisionPolicy: current.droneDecisionPolicy,
                decisionAutoEnabled: true,
                decisionMode: current.droneDecisionMode,
                decisionWeights: { loot: current.droneDecisionScoreLoot, risk: current.droneDecisionScoreRisk },
                locationId: current.droneLocationId,
                goalId: current.droneGoalId,
                targetLocationConfigId: DRONE_EXPEDITION_PROFILE.locationConfigId,
                targetMissionConfigId: DRONE_EXPEDITION_PROFILE.missionConfigId,
                resolvedEventKeys: new Set(resolvedEvents.map((entry) => entry.key)),
            }, { decisionsOnly: true });
            const transient = !result.ok && isTransientDroneFailure(result.error.code, result.error.message);
            this.last = result.ok
                ? { at: this.deps.clock.now(), status: result.value.status, message: result.value.message }
                : { at: this.deps.clock.now(), status: transient ? 'waiting' : 'error', message: result.error.message };
            this.deps.logger[result.ok || transient ? 'info' : 'warn'](
                'auto-drone',
                `Drone decision check finished: ${this.last.status} — ${this.last.message}`,
                { status: this.last.status, message: this.last.message },
            );
            const nextResolved = result.ok && result.value.eventKey
                ? withResolvedEvent(resolvedEvents, result.value.eventKey, this.deps.clock.now())
                : resolvedEvents;
            await this.deps.state.set('auto-drone', {
                phase: 'idle',
                nextActionAt: this.deps.clock.now() + AUTO_DRONE_ACTIVE_RETRY_MS,
                lastError: result.ok || transient ? null : result.error.message,
                payload: {
                    resolvedEvents: nextResolved,
                    last: this.last,
                    activeMissionId: null,
                },
            });
            const latest = await this.deps.settings.get();
            if (!latest.helperMode && !latest.autoDroneEnabled && droneDecisionAutoActive(latest)) {
                this.deps.scheduler.create(AUTO_DRONE_RETRY_ALARM, { when: this.deps.clock.now() + AUTO_DRONE_ACTIVE_RETRY_MS });
            }
        } finally {
            this.running = false;
            await lease.release();
        }
    }

    async run(): Promise<void> {
        if (this.running) return;
        const initial = await this.deps.settings.get();
        if (!initial.autoDroneEnabled) {
            await this.runDecisionsOnly();
            return;
        }
        this.running = true;
        const lease = await acquireAutomationLease(this.deps.state, 'auto-drone');
        if (!lease) {
            this.running = false;
            this.deps.logger.info('auto-drone', 'Auto Drone skipped: lease held by another worker');
            return;
        }
        try {
            const current = await this.deps.settings.get();
            if (!current.autoDroneEnabled || current.helperMode) return;
            const storedState = await this.deps.state.get('auto-drone');
            const resolvedEvents = freshResolvedEvents(storedState.payload, this.deps.clock.now());
            this.deps.logger.info('auto-drone', 'Auto Drone run started', {
                repairEnabled: current.droneRepairEnabled,
                repairThreshold: current.droneRepairThreshold,
                repairTarget: current.droneRepairTarget,
                repairOnCharge: current.droneRepairOnCharge,
                decisionPolicy: current.droneDecisionPolicy,
                locationId: current.droneLocationId,
            });
            const result = await this.deps.droneAuto.runOnce({
                repairEnabled: current.droneRepairEnabled,
                repairThreshold: current.droneRepairThreshold,
                repairTarget: current.droneRepairTarget,
                repairOnCharge: current.droneRepairOnCharge,
                decisionPolicy: current.droneDecisionPolicy,
                decisionAutoEnabled: current.droneDecisionAutoEnabled,
                decisionMode: current.droneDecisionMode,
                decisionWeights: { loot: current.droneDecisionScoreLoot, risk: current.droneDecisionScoreRisk },
                locationId: current.droneLocationId,
                goalId: current.droneGoalId,
                targetLocationConfigId: DRONE_EXPEDITION_PROFILE.locationConfigId,
                targetMissionConfigId: DRONE_EXPEDITION_PROFILE.missionConfigId,
                resolvedEventKeys: new Set(resolvedEvents.map((entry) => entry.key)),
            });
            const transient = !result.ok && isTransientDroneFailure(result.error.code, result.error.message);
            this.last = result.ok
                ? { at: this.deps.clock.now(), status: result.value.status, message: result.value.message }
                : { at: this.deps.clock.now(), status: transient ? 'waiting' : 'error', message: result.error.message };
            this.deps.logger[result.ok || transient ? 'info' : 'warn'](
                'auto-drone',
                `Auto Drone run finished: ${this.last.status} — ${this.last.message}`,
                { status: this.last.status, message: this.last.message },
            );
            const nextResolved = result.ok && result.value.eventKey
                ? withResolvedEvent(resolvedEvents, result.value.eventKey, this.deps.clock.now())
                : resolvedEvents;
            const phase = result.ok
                ? (result.value.status === 'launched' || result.value.status === 'repaired'
                    || result.value.blockedReason === 'active-mission' || result.value.blockedReason === 'repairing'
                    ? 'running'
                    : result.value.status === 'blocked' ? 'blocked' : 'idle')
                : transient ? 'idle' : 'blocked';
            await this.deps.state.set('auto-drone', {
                phase,
                nextActionAt: null,
                lastError: result.ok || transient ? null : result.error.message,
                payload: {
                    resolvedEvents: nextResolved,
                    last: this.last,
                    activeMissionId: result.ok ? result.value.missionId : null,
                },
            });
            // "Auto send rewards to mailbox" is a user-facing switch; the completed
            // mission is only handed to Auto Mail when it is on.
            if (result.ok && result.value.status === 'completed' && current.droneAutoSendEnabled) void this.deps.runAutoMail();
            if (result.ok && result.value.status === 'insufficient-credits') {
                if (/repair/i.test(result.value.message)) {
                    await this.deps.settings.update({ droneRepairEnabled: false });
                    this.deps.logger.warn('auto-drone', 'Auto repair disabled after repair payment failure', { reason: result.value.message });
                } else {
                    await this.deps.settings.update({ autoDroneEnabled: false });
                    await this.deps.scheduler.clear(AUTO_DRONE_ALARM);
                    await this.deps.scheduler.clear(AUTO_DRONE_RETRY_ALARM);
                    await this.scheduleDecisionRetryIfActive();
                    this.deps.logger.warn('auto-drone', 'Auto Drone disabled after payment failure', { reason: result.value.message });
                }
            }
            if (result.ok && result.value.status === 'blocked' && /destroyed/i.test(result.value.message)) {
                await this.deps.settings.update({ autoDroneEnabled: false });
                await this.deps.scheduler.clear(AUTO_DRONE_ALARM);
                await this.deps.scheduler.clear(AUTO_DRONE_RETRY_ALARM);
                await this.scheduleDecisionRetryIfActive();
                this.deps.logger.warn('auto-drone', 'Auto Drone disabled because the drone is destroyed', { reason: result.value.message });
            }
            if (result.ok && result.value.status === 'rate-limited') {
                this.deps.scheduler.create(AUTO_DRONE_RETRY_ALARM, { when: this.deps.clock.now() + (result.value.retryAfterMs ?? 60_000) });
            } else if (result.ok && (result.value.status === 'repaired' || result.value.blockedReason === 'repairing')) {
                // Maintenance takes a long time; use the reported remaining time
                // when available, otherwise check again in 30 minutes.
                const wait = Math.min(
                    result.value.retryAfterMs ?? AUTO_DRONE_MAINTENANCE_RETRY_MS,
                    AUTO_DRONE_MAINTENANCE_RETRY_MS,
                );
                this.deps.scheduler.create(AUTO_DRONE_RETRY_ALARM, { when: this.deps.clock.now() + Math.max(60_000, wait) });
            } else if (result.ok && (
                result.value.status === 'launched'
                || result.value.blockedReason === 'active-mission'
            )) {
                // Check back soon for in-flight decisions and completion.
                this.deps.scheduler.create(AUTO_DRONE_RETRY_ALARM, { when: this.deps.clock.now() + AUTO_DRONE_ACTIVE_RETRY_MS });
            } else if (!result.ok && transient) {
                // Startup and transient socket failures are retried instead of
                // being left as a permanent red status.
                this.deps.scheduler.create(AUTO_DRONE_RETRY_ALARM, { when: this.deps.clock.now() + AUTO_DRONE_ACTIVE_RETRY_MS });
            }
        } finally {
            this.running = false;
            await lease.release();
        }
    }
}
