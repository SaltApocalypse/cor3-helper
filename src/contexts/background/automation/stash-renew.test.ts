import { describe, expect, it } from 'vitest';
import { settingsV1Schema } from '../../../contracts/storage.js';
import { AutomationStateStore } from '../../../infrastructure/storage/automation-state-store.js';
import { MemoryStorageArea } from '../../../infrastructure/storage/storage-area.js';
import { StashRenewCoordinator, type StashRenewDeps } from './stash-renew.js';
import { AUTO_STASH_RENEW_ALARM } from './alarm-ids.js';

const ACTIVE_UNTIL = '2026-12-01T13:00:00.000Z';
const GRACE_UNTIL = '2026-12-01T15:00:00.000Z';

function baseSettings() {
    return {
        ...settingsV1Schema.parse({}),
        autoStashRenewEnabled: true,
        helperMode: false,
    };
}

function logger() {
    return {
        debug: () => undefined,
        info: () => undefined,
        warn: () => undefined,
        error: () => undefined,
    };
}

function specialistPayload(expiresAt: string, gracePeriodEndAt: string | null = GRACE_UNTIL) {
    return {
        specialists: [{
            id: 'engineer-1',
            specialistType: 'ENGINEER',
            temporary: [{
                owned: true,
                status: 'ACTIVE',
                kind: 'TEMPORARY',
                level: 2,
                bonusSlots: 40,
                expiresAt,
                gracePeriodEndAt,
                prices: [{ id: 'renew-40', credits: 5000 }],
            }],
        }],
    };
}

function makeCoordinator(now: number, overrides: Partial<StashRenewDeps> = {}) {
    const settings = baseSettings();
    const created: Array<{ alarm: string; when?: number }> = [];
    const deps: StashRenewDeps = {
        settings: {
            get: async () => settings,
            update: async (patch) => ({ ...settings, ...patch }),
        },
        scheduler: {
            create: (alarm, timing) => {
                created.push({ alarm, ...('when' in timing ? { when: timing.when } : {}) });
            },
            clear: async () => undefined,
            get: async () => null,
        },
        logger: logger(),
        clock: { now: () => now },
        state: new AutomationStateStore(new MemoryStorageArea(), () => now),
        specialists: {
            getState: async () => ({ ok: true as const, value: specialistPayload(ACTIVE_UNTIL) }),
            purchase: async () => ({ ok: true as const, value: undefined }),
        },
        ...overrides,
    };
    return { coordinator: new StashRenewCoordinator(deps), created, deps };
}

describe('StashRenewCoordinator', () => {
    it('waits for an expansion when none is active', async () => {
        const { coordinator, created } = makeCoordinator(1_000, {
            specialists: {
                getState: async () => ({ ok: true as const, value: { specialists: [] } }),
                purchase: async () => ({ ok: true as const, value: undefined }),
            },
        });
        await coordinator.run();
        expect(created).toHaveLength(1);
        expect(created[0]?.alarm).toBe(AUTO_STASH_RENEW_ALARM);
        const status = await coordinator.status();
        expect(status.last?.status).toBe('waiting');
        expect(status.nextActionAt).toBe(1_000 + 60 * 60_000);
    });

    it('schedules one check just after the paid term ends', async () => {
        const now = Date.parse('2026-12-01T12:00:00.000Z');
        const { coordinator, created } = makeCoordinator(now);
        await coordinator.run();
        expect(created[0]?.when).toBe(Date.parse(ACTIVE_UNTIL) + 30_000);
        expect((await coordinator.status()).last?.status).toBe('scheduled');
    });

    it('reports a failed renewal and retries after one minute', async () => {
        const now = Date.parse('2026-12-01T14:00:00.000Z');
        const { coordinator, created } = makeCoordinator(now, {
            specialists: {
                getState: async () => ({ ok: true as const, value: specialistPayload(ACTIVE_UNTIL) }),
                purchase: async () => ({ ok: false as const, error: { code: 'SPECIALIST_FAILED', message: 'not ready' } }),
            },
        });
        await coordinator.run();
        const status = await coordinator.status();
        expect(status.enabled).toBe(true);
        expect(status.notice?.kind).toBe('failure');
        expect(status.notice?.reason).toContain('not ready');
        expect(status.nextActionAt).toBe(now + 60_000);
        expect(created[0]?.when).toBe(now + 60_000);
    });

    it('shows the grace-ended notice once and keeps it dismissed', async () => {
        const now = Date.parse('2026-12-01T14:00:00.000Z');
        const { coordinator } = makeCoordinator(now, {
            specialists: {
                getState: async () => ({
                    ok: true as const,
                    value: specialistPayload('2026-12-01T11:00:00.000Z', '2026-12-01T13:00:00.000Z'),
                }),
                purchase: async () => ({ ok: true as const, value: undefined }),
            },
        });
        await coordinator.run();
        expect((await coordinator.status()).notice?.kind).toBe('grace-ended');

        await coordinator.dismissNotice();
        expect((await coordinator.status()).notice).toBeNull();

        await coordinator.run();
        expect((await coordinator.status()).notice).toBeNull();
    });
});
