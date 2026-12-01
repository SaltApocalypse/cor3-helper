import type { SettingsV1 } from '../../../contracts/storage.js';
import type { Result } from '../../../kernel/result.js';
import type { GameError } from '../../../application/game/ports.js';
import { mapSpecialistState } from '../../../application/specialists/map.js';
import {
    currentExpansion,
    nextRenewalCheckAt,
    renewalFailureDelayMs,
    renewalPhase,
    renewalPrice,
    STASH_RENEW_WATCH_MS,
    STASH_RENEW_WINDOW_RETRIES,
    STASH_RENEW_WINDOW_RETRY_MS,
    type StashRenewalPhase,
} from '../../../domains/specialists/renewal.js';
import type { SpecialistPurchase } from '../../../domains/specialists/model.js';
import type { StashRenewLast, StashRenewNotice, StashRenewStatus } from '../../../application/specialists/renewal-status.js';
import type { AutomationLogger, SchedulerPort, SettingsPort } from '../../../application/automation/ports.js';
import type { AutomationStateStore } from '../../../infrastructure/storage/automation-state-store.js';
import { AUTO_STASH_RENEW_ALARM } from './alarm-ids.js';

export interface StashSpecialistPort {
    getState(): Promise<Result<unknown, GameError>>;
    purchase(purchase: SpecialistPurchase): Promise<Result<void, GameError>>;
}

export interface StashRenewDeps {
    readonly settings: Pick<SettingsPort, 'get' | 'update'>;
    readonly scheduler: SchedulerPort;
    readonly logger: AutomationLogger;
    readonly clock: { now(): number };
    readonly state: AutomationStateStore;
    readonly specialists: StashSpecialistPort;
}

const STATE_KEY = 'stash-renew';
const RENEWAL_SETTLE_MS = 2_000;

function errorText(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

interface StashRenewStatePayload {
    readonly notice: StashRenewNotice | null;
    readonly last: StashRenewLast | null;
    readonly failureAttempt: number;
    /** The grace-ended notice is shown once; dismissing it must stick. */
    readonly graceNoticeSent: boolean;
}

function parseNotice(value: unknown): StashRenewNotice | null {
    if (!value || typeof value !== 'object') return null;
    const entry = value as { at?: unknown; reason?: unknown; kind?: unknown };
    return typeof entry.at === 'number'
        && typeof entry.reason === 'string'
        && (entry.kind === 'failure' || entry.kind === 'grace-ended')
        ? { at: entry.at, reason: entry.reason, kind: entry.kind }
        : null;
}

function parseLast(value: unknown): StashRenewLast | null {
    if (!value || typeof value !== 'object') return null;
    const entry = value as { at?: unknown; status?: unknown; message?: unknown };
    return typeof entry.at === 'number'
        && typeof entry.message === 'string'
        && (entry.status === 'scheduled' || entry.status === 'renewed' || entry.status === 'failed' || entry.status === 'waiting' || entry.status === 'expired')
        ? { at: entry.at, status: entry.status, message: entry.message }
        : null;
}

function payloadOf(raw: Readonly<Record<string, unknown>>): StashRenewStatePayload {
    return {
        notice: parseNotice(raw.notice),
        last: parseLast(raw.last),
        failureAttempt: typeof raw.failureAttempt === 'number' && Number.isFinite(raw.failureAttempt)
            ? Math.max(0, Math.floor(raw.failureAttempt))
            : 0,
        graceNoticeSent: raw.graceNoticeSent === true,
    };
}

export class StashRenewCoordinator {
    private running = false;
    /** A manual purchase needs a moment before the game exposes the new term. */
    private suppressUntil = 0;

    constructor(private readonly deps: StashRenewDeps) {}

    async status(): Promise<StashRenewStatus> {
        const settings = await this.deps.settings.get();
        const stored = await this.deps.state.get(STATE_KEY);
        const payload = payloadOf(stored.payload);
        return {
            enabled: settings.autoStashRenewEnabled,
            available: true,
            notice: payload.notice,
            nextActionAt: stored.nextActionAt,
            last: payload.last,
        };
    }

    async enable(): Promise<SettingsV1> {
        const next = await this.deps.settings.update({ autoStashRenewEnabled: true });
        await this.deps.state.set(STATE_KEY, {
            phase: 'idle',
            nextActionAt: null,
            lastError: null,
            payload: { notice: null, last: null, failureAttempt: 0, graceNoticeSent: false },
        });
        void this.run();
        return next;
    }

    async disable(): Promise<SettingsV1> {
        const next = await this.deps.settings.update({ autoStashRenewEnabled: false });
        await this.deps.scheduler.clear(AUTO_STASH_RENEW_ALARM);
        await this.deps.state.set(STATE_KEY, {
            phase: 'idle',
            nextActionAt: null,
            lastError: null,
            payload: { notice: null, last: null, failureAttempt: 0, graceNoticeSent: false },
        });
        return next;
    }

    /** Clears the alarm and stored status when the switch is turned off elsewhere. */
    async reset(): Promise<void> {
        await this.deps.scheduler.clear(AUTO_STASH_RENEW_ALARM);
        await this.deps.state.set(STATE_KEY, {
            phase: 'idle',
            nextActionAt: null,
            lastError: null,
            payload: { notice: null, last: null, failureAttempt: 0, graceNoticeSent: false },
        });
    }

    async dismissNotice(): Promise<void> {
        const stored = await this.deps.state.get(STATE_KEY);
        const payload = payloadOf(stored.payload);
        if (payload.notice === null) return;
        await this.deps.state.set(STATE_KEY, {
            phase: stored.phase,
            nextActionAt: stored.nextActionAt,
            payload: { ...stored.payload, notice: null },
        });
    }

    /** Called after a manual purchase/renewal so the schedule follows the new term. */
    notifyPurchase(): void {
        this.suppressUntil = this.deps.clock.now() + RENEWAL_SETTLE_MS * 2;
        setTimeout(() => { void this.run(); }, RENEWAL_SETTLE_MS * 2);
    }

    private async schedule(nextAt: number, last: StashRenewLast, payload: Partial<StashRenewStatePayload> = {}): Promise<void> {
        await this.deps.state.set(STATE_KEY, {
            phase: 'waiting',
            nextActionAt: nextAt,
            lastError: last.status === 'failed' ? last.message : null,
            payload: {
                notice: payload.notice ?? null,
                last,
                failureAttempt: payload.failureAttempt ?? 0,
                graceNoticeSent: payload.graceNoticeSent ?? false,
            },
        });
        this.deps.scheduler.create(AUTO_STASH_RENEW_ALARM, { when: nextAt });
        this.deps.logger.info('stash-renew', `Warehouse expansion renewal scheduled: ${last.message}`, {
            nextAt,
            status: last.status,
        });
    }

    /** Three quick one-minute retries, then the 5/10/20-minute backoff. */
    private retryDelay(attempt: number): number {
        return attempt <= STASH_RENEW_WINDOW_RETRIES
            ? STASH_RENEW_WINDOW_RETRY_MS
            : renewalFailureDelayMs(attempt - STASH_RENEW_WINDOW_RETRIES);
    }

    private async fail(reason: string, attempt: number, nextAt: number): Promise<void> {
        const last: StashRenewLast = {
            at: this.deps.clock.now(),
            status: 'failed',
            message: reason,
        };
        const notice: StashRenewNotice = {
            at: this.deps.clock.now(),
            reason,
            kind: 'failure',
        };
        await this.schedule(nextAt, last, { notice, failureAttempt: attempt });
        this.deps.logger.warn('stash-renew', `Warehouse expansion renewal failed: ${reason}`, {
            nextAt,
            attempt,
        });
    }

    async run(): Promise<void> {
        if (this.running) return;
        this.running = true;
        try {
            const settings = await this.deps.settings.get();
            if (!settings.autoStashRenewEnabled || settings.helperMode) return;
            const now = this.deps.clock.now();
            // Do not race a manual purchase that the game has not applied yet.
            if (now < this.suppressUntil) return;
            const stored = await this.deps.state.get(STATE_KEY);
            const payload = payloadOf(stored.payload);
            const result = await this.deps.specialists.getState();
            if (!result.ok) {
                const attempt = payload.failureAttempt + 1;
                await this.fail(
                    `Could not read the warehouse expansion: ${result.error.message}`,
                    attempt,
                    now + this.retryDelay(attempt),
                );
                return;
            }
            const mapped = mapSpecialistState(result.value);
            if (!mapped) {
                const attempt = payload.failureAttempt + 1;
                await this.fail('Warehouse expansion data is invalid', attempt, now + this.retryDelay(attempt));
                return;
            }
            const expansion = currentExpansion(mapped.expansions, now);
            if (!expansion) {
                const expired = mapped.expansions.some((entry) => renewalPhase(entry, now) === 'expired');
                if (expired) {
                    const last: StashRenewLast = {
                        at: now,
                        status: 'expired',
                        message: 'The renewal window has ended',
                    };
                    await this.schedule(now + STASH_RENEW_WATCH_MS, last, {
                        notice: payload.graceNoticeSent
                            ? payload.notice
                            : {
                                at: now,
                                reason: 'The warehouse expansion renewal window has ended',
                                kind: 'grace-ended',
                            },
                        failureAttempt: 0,
                        graceNoticeSent: true,
                    });
                } else {
                    const last: StashRenewLast = {
                        at: now,
                        status: 'waiting',
                        message: 'Waiting for an active warehouse expansion',
                    };
                    await this.schedule(now + STASH_RENEW_WATCH_MS, last, {
                        notice: payload.notice?.kind === 'grace-ended' && !payload.graceNoticeSent
                            ? payload.notice
                            : null,
                        failureAttempt: 0,
                        graceNoticeSent: payload.graceNoticeSent,
                    });
                }
                return;
            }
            const phase: StashRenewalPhase = renewalPhase(expansion, now);
            if (phase === 'active') {
                const nextAt = nextRenewalCheckAt(expansion, now);
                const last: StashRenewLast = {
                    at: now,
                    status: 'scheduled',
                    message: `Waiting for the renewal window at ${new Date(nextAt ?? now).toISOString()}`,
                };
                await this.schedule(nextAt ?? now + STASH_RENEW_WATCH_MS, last, {
                    notice: null,
                    failureAttempt: 0,
                    graceNoticeSent: false,
                });
                return;
            }
            if (phase === 'expired') {
                const last: StashRenewLast = {
                    at: now,
                    status: 'expired',
                    message: 'The renewal window has ended',
                };
                await this.schedule(now + STASH_RENEW_WATCH_MS, last, {
                    notice: payload.graceNoticeSent
                        ? payload.notice
                        : {
                            at: now,
                            reason: 'The warehouse expansion renewal window has ended',
                            kind: 'grace-ended',
                        },
                    failureAttempt: 0,
                    graceNoticeSent: true,
                });
                return;
            }

            const price = renewalPrice(expansion, mapped.offers);
            if (!price) {
                await this.fail('The renewal price is unavailable', payload.failureAttempt, now + renewalFailureDelayMs(payload.failureAttempt + 1));
                return;
            }
            const bought = await this.deps.specialists.purchase({
                specialistType: expansion.specialistType,
                kind: expansion.kind,
                level: expansion.level,
                priceId: price.priceId,
            });
            if (!bought.ok) {
                const attempt = payload.failureAttempt + 1;
                await this.fail(bought.error.message, attempt, now + this.retryDelay(attempt));
                return;
            }
            await new Promise((resolve) => setTimeout(resolve, RENEWAL_SETTLE_MS));
            const refreshed = await this.deps.specialists.getState();
            const refreshedState = refreshed.ok ? mapSpecialistState(refreshed.value) : null;
            const renewed = refreshedState
                ? currentExpansion(refreshedState.expansions, this.deps.clock.now())
                : null;
            const oldExpiresAt = Date.parse(expansion.expiresAt ?? '');
            const newExpiresAt = renewed ? Date.parse(renewed.expiresAt ?? '') : Number.NaN;
            if (renewed && Number.isFinite(newExpiresAt) && (!Number.isFinite(oldExpiresAt) || newExpiresAt > oldExpiresAt)) {
                const nextAt = nextRenewalCheckAt(renewed, this.deps.clock.now());
                const last: StashRenewLast = {
                    at: this.deps.clock.now(),
                    status: 'renewed',
                    message: `Renewed level ${renewed.level}`,
                };
                await this.schedule(nextAt ?? this.deps.clock.now() + STASH_RENEW_WATCH_MS, last, { notice: null, failureAttempt: 0 });
                this.deps.logger.info('stash-renew', 'Warehouse expansion renewed', {
                    level: renewed.level,
                    expiresAt: renewed.expiresAt,
                });
                return;
            }
            const attempt = payload.failureAttempt + 1;
            await this.fail(
                'Renewal was sent but the expiration did not extend',
                attempt,
                this.deps.clock.now() + this.retryDelay(attempt),
            );
        } catch (error) {
            await this.fail(
                `Unexpected renewal error: ${errorText(error)}`,
                0,
                this.deps.clock.now() + STASH_RENEW_WINDOW_RETRY_MS,
            );
        } finally {
            this.running = false;
        }
    }
}
