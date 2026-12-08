import type { SettingsV1 } from '../../../contracts/storage.js';
import { expeditionMysteryEggSchema } from '../../../contracts/expedition.js';
import {
    autoExpeditionPayloadSchema,
    expeditionNoticeSchema,
    expeditionPauseNoticeSchema,
    expeditionPreparationSchema,
} from '../../../contracts/automation-state.js';
import type { ExpeditionPauseNotice } from '../../../application/expeditions/pause.js';
import { mercDecisionAutoActive } from '../../../application/expeditions/decision-settings.js';
import type { ActiveExpedition } from '../../../domains/expeditions/model.js';
import type { AutomationState } from '../../../infrastructure/storage/automation-state-store.js';
import type { Result } from '../../../kernel/result.js';
import { AUTO_EXPEDITION_ALARM, AUTO_EXPEDITION_RETRY_ALARM } from './alarm-ids.js';
import { ExpeditionCycle } from './expedition-cycle.js';
import { AUTO_EXPEDITION_DISABLE_NOTICE_KEY, MYSTERY_EGG_STATE_KEY } from './expedition-types.js';
import type {
    AutoExpeditionDeps,
    AutoExpeditionLast,
    ExpeditionDisableNotice,
    ExpeditionPreparation,
    ExpeditionRunState,
} from './expedition-types.js';

export type { AutoExpeditionLast, ExpeditionPreparation } from './expedition-types.js';

export class AutoExpeditionCoordinator {
    private readonly state: ExpeditionRunState = {
        running: false,
        last: null,
        preparation: null,
        preparationCancelled: false,
        lastViewAt: 0,
        lastDecision: null,
    };
    private readonly cycle: ExpeditionCycle;
    private lastDecisionNudge: { readonly key: string; readonly at: number } | null = null;

    constructor(private readonly deps: AutoExpeditionDeps) {
        this.cycle = new ExpeditionCycle(deps, this.state);
    }

    isRunning(): boolean {
        return this.state.running;
    }

    /**
     * The background worker that owned the lease is gone after a browser or
     * extension restart. Without this, the first cycle after an update waits
     * out the full ten-minute lease and can miss a short-lived decision.
     */
    async releaseLeakedLease(): Promise<void> {
        const stored = await this.deps.state.get('auto-expedition');
        const owner = stored.leaseOwner;
        if (typeof owner !== 'string' || owner.length === 0) return;
        await this.deps.state.releaseLease('auto-expedition', owner);
        this.deps.logger.info('auto-expedition', 'Released a stale expedition lease from a previous worker');
    }

    /**
     * A decision is time-sensitive and can be visible for only a few minutes.
     * The UI poll and the socket event both call this so the interval alarm is
     * not the only way to notice it.
     */
    async onDecisionsSeen(decisions: readonly unknown[]): Promise<void> {
        if (decisions.length === 0) return;
        const current = await this.deps.settings.get();
        if (current.helperMode || !mercDecisionAutoActive(current)) return;
        if (this.state.running) return;
        const now = this.deps.clock.now();
        const decision = (decisions[0] ?? {}) as { id?: unknown; messageId?: unknown; expeditionId?: unknown };
        const decisionId = typeof decision.id === 'string'
            ? decision.id
            : typeof decision.messageId === 'string' ? decision.messageId : null;
        const expeditionId = typeof decision.expeditionId === 'string' ? decision.expeditionId : null;
        const existing = this.state.lastDecision;
        if (decisionId !== null && existing !== null && existing.id === decisionId) {
            if (existing.chosenOptionId !== null || existing.resolvedAt !== null) return;
            if (existing.autoRespondAt !== null && existing.autoRespondAt > now) {
                this.deps.scheduler.create(AUTO_EXPEDITION_RETRY_ALARM, { when: existing.autoRespondAt });
                return;
            }
        }
        const key = `${expeditionId ?? ''}:${decisionId ?? 'unknown'}`;
        if (this.lastDecisionNudge?.key === key && now - this.lastDecisionNudge.at < 10_000) return;
        this.lastDecisionNudge = { key, at: now };
        this.deps.logger.info('auto-expedition', 'Expedition decision seen; running an immediate check', {
            decisionId,
            expeditionId,
        });
        // Force bypasses a pause/preparation gate; a decision still needs an
        // answer even while a launch is being prepared.
        void this.run({ force: true });
    }

    lastRun(): AutoExpeditionLast | null {
        return this.state.last;
    }

    preparation(): ExpeditionPreparation | null {
        return this.state.preparation;
    }

    markViewSeen(): void {
        this.state.lastViewAt = this.deps.clock.now();
    }

    lastViewedAt(): number {
        return this.state.lastViewAt;
    }

    restore(state: AutomationState): void {
        const parsed = autoExpeditionPayloadSchema.safeParse(state.payload);
        const payload = parsed.success ? parsed.data : null;
        if (payload?.last) {
            const last = payload.last;
            this.state.last = {
                at: last.at,
                decisions: last.decisions,
                launched: last.launched,
                error: last.error,
                ...(last.message !== undefined ? { message: last.message } : {}),
                ...(last.paid !== undefined ? { paid: last.paid } : {}),
                ...(last.selectedMerc !== undefined ? { selectedMerc: last.selectedMerc } : {}),
                ...(last.marketKey !== undefined ? { marketKey: last.marketKey } : {}),
            };
        }
        if (payload?.decision) this.state.lastDecision = payload.decision;
        if (state.phase === 'preparing'
            && state.nextActionAt !== null
            && state.nextActionAt > this.deps.clock.now()) {
            const prepared = expeditionPreparationSchema.safeParse(state.payload);
            const value = prepared.success ? prepared.data : expeditionPreparationSchema.parse({});
            this.state.preparation = {
                id: state.runId ?? `expedition-prep-${state.startedAt}`,
                startedAt: state.startedAt || this.deps.clock.now(),
                until: state.nextActionAt,
                mercenaryName: value.mercenaryName,
                marketKey: value.marketKey,
                marketLabel: value.marketLabel,
                totalCost: value.totalCost,
                riskScore: value.riskScore,
                insurance: value.insurance,
                insuranceCost: value.insuranceCost,
                locationName: value.locationName,
            };
        }
    }

    private async readDisableNotice(): Promise<ExpeditionDisableNotice | null> {
        const stored = await this.deps.state.get(AUTO_EXPEDITION_DISABLE_NOTICE_KEY);
        const parsed = expeditionNoticeSchema.safeParse(stored.payload.notice);
        return parsed.success ? parsed.data : null;
    }

    async dismissDisableNotice(): Promise<void> {
        await this.deps.state.clear(AUTO_EXPEDITION_DISABLE_NOTICE_KEY);
    }

    private pauseOf(stored: { readonly payload: Readonly<Record<string, unknown>> }): ExpeditionPauseNotice | null {
        const parsed = expeditionPauseNoticeSchema.safeParse(stored.payload.pause);
        return parsed.success ? parsed.data : null;
    }

    async dismissPauseNotice(): Promise<void> {
        const stored = await this.deps.state.get('auto-expedition');
        if (!stored.payload.pause) return;
        await this.deps.state.set('auto-expedition', {
            phase: stored.phase,
            nextActionAt: stored.nextActionAt,
            payload: { ...stored.payload, pause: null },
        });
    }

    async status() {
        const current = await this.deps.settings.get();
        const storedEgg = await this.deps.state.get(MYSTERY_EGG_STATE_KEY);
        const storedCycle = await this.deps.state.get('auto-expedition');
        const parsedEgg = expeditionMysteryEggSchema.safeParse(storedEgg.payload.egg);
        const stored = parsedEgg.success ? parsedEgg.data : null;
        return {
            enabled: current.autoExpeditionEnabled,
            intervalMinutes: current.autoExpeditionIntervalMinutes,
            running: this.state.running,
            dataStale: this.state.lastViewAt === 0 || this.deps.clock.now() - this.state.lastViewAt > 5 * 60_000,
            preparation: this.state.preparation,
            last: this.state.last,
            decision: this.state.lastDecision,
            egg: stored,
            disableNotice: await this.readDisableNotice(),
            phase: storedCycle.phase,
            nextActionAt: storedCycle.nextActionAt,
            pauseNotice: this.pauseOf(storedCycle),
        };
    }

    /** Hide the easter egg once a new expedition has actually started. */
    async clearMysteryEggIfExpeditionStarted(expeditions: readonly ActiveExpedition[]): Promise<void> {
        const stored = await this.deps.state.get(MYSTERY_EGG_STATE_KEY);
        const parsed = expeditionMysteryEggSchema.safeParse(stored.payload.egg);
        if (!parsed.success) return;
        const started = expeditions.some((entry) =>
            entry.id !== parsed.data.expeditionId
            && /PREPAR|IN_PROGRESS|RUNNING|ACTIVE/.test(entry.status.toUpperCase()));
        if (started) await this.deps.state.clear(MYSTERY_EGG_STATE_KEY);
    }

    async enable(intervalMinutes?: number): Promise<Result<SettingsV1, { readonly code: string; readonly message: string }>> {
        await this.releaseLeakedLease();
        const next = await this.deps.settings.update({
            autoExpeditionEnabled: true,
            ...(intervalMinutes !== undefined ? { autoExpeditionIntervalMinutes: intervalMinutes } : {}),
        });
        await this.deps.state.clear(AUTO_EXPEDITION_DISABLE_NOTICE_KEY);
        await this.deps.state.set('auto-expedition', {
            phase: 'idle',
            runId: null,
            nextActionAt: null,
            lastError: null,
            payload: { last: this.state.last },
        });
        this.deps.scheduler.create(AUTO_EXPEDITION_ALARM, { periodInMinutes: next.autoExpeditionIntervalMinutes });
        // Apply the switch immediately; the 30 s preparation window follows.
        void this.run({ force: true });
        return { ok: true, value: next };
    }

    async disable(): Promise<SettingsV1> {
        this.state.preparationCancelled = true;
        const next = await this.deps.settings.update({ autoExpeditionEnabled: false });
        await this.deps.scheduler.clear(AUTO_EXPEDITION_ALARM);
        await this.deps.scheduler.clear(AUTO_EXPEDITION_RETRY_ALARM);
        // A manual toggle-off is not an error notice.
        await this.deps.state.clear(AUTO_EXPEDITION_DISABLE_NOTICE_KEY);
        await this.deps.state.set('auto-expedition', {
            phase: 'idle',
            runId: null,
            nextActionAt: null,
            lastError: null,
            payload: { last: this.state.last },
        });
        const current = await this.deps.settings.get();
        if (!current.helperMode && mercDecisionAutoActive(current)) {
            this.deps.scheduler.create(AUTO_EXPEDITION_RETRY_ALARM, { when: this.deps.clock.now() + 30_000 });
        }
        return next;
    }

    cancelPreparation(): void {
        if (this.state.preparation) {
            this.state.preparationCancelled = true;
            this.deps.logger.info('auto-expedition', 'Expedition preparation cancellation requested');
        }
        // Cancelling the preparation is a user decision to stop the automation,
        // not just to skip the current launch.
        void this.disable();
    }

    /** Helper Mode / disable cancels the preparation window even before it starts. */
    cancelRun(): void {
        this.state.preparationCancelled = true;
    }

    async run(options: { readonly force?: boolean } = {}): Promise<void> {
        await this.cycle.run(options);
    }

    async respondDecision(expeditionId: string, messageId: string, optionId: string): Promise<Result<void, { readonly code: string; readonly message: string }>> {
        const result = await this.deps.service.respond(expeditionId, messageId, optionId);
        if (!result.ok) return result;
        const decision = this.state.lastDecision;
        if (decision && decision.id === messageId && decision.expeditionId === expeditionId) {
            this.state.lastDecision = {
                ...decision,
                chosenOptionId: optionId,
                resolvedAt: this.deps.clock.now(),
                resolvedBy: 'manual',
                autoRespondAt: null,
            };
            await this.deps.scheduler.clear(AUTO_EXPEDITION_RETRY_ALARM);
            await this.deps.state.set('auto-expedition', {
                phase: 'running',
                nextActionAt: null,
                payload: { last: this.state.last, decision: this.state.lastDecision },
            });
        }
        return result;
    }
}
