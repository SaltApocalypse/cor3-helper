import type { AutomationStateStore } from '../../../infrastructure/storage/automation-state-store.js';

/**
 * Shared lease acquisition for the automation coordinators.
 *
 * Every coordinator used to repeat the same three details: the owner string
 * (`<key>:<uuid>`), the 10 minute TTL and the release call. Keeping them here
 * means a coordinator cannot release with the wrong owner or forget the TTL.
 *
 * The `running` flag and the body stay in each coordinator on purpose: wrapping
 * the body would re-indent every cycle for no behaviour change.
 */

export const AUTOMATION_LEASE_TTL_MS = 10 * 60_000;

export interface AutomationLease {
    release(): Promise<void>;
}

/**
 * Returns `null` when another worker already holds the lease. Callers must
 * clear their `running` flag and schedule their own retry in that case.
 */
export async function acquireAutomationLease(
    state: Pick<AutomationStateStore, 'acquireLease' | 'releaseLease'>,
    key: string,
    ttlMs: number = AUTOMATION_LEASE_TTL_MS,
): Promise<AutomationLease | null> {
    const owner = `${key}:${crypto.randomUUID()}`;
    const acquired = await state.acquireLease(key, owner, ttlMs);
    if (!acquired) return null;
    return { release: () => state.releaseLease(key, owner) };
}
