import type { JobRetryCheck } from './job-locks.js';

const RETRY_GRACE_MS = 15_000;

export function retryCheckAt(check: JobRetryCheck): number {
    return check.until + RETRY_GRACE_MS;
}

export function nextRetryCheck(checks: Iterable<JobRetryCheck>, recheckAt: number): { at: number; reason: JobRetryCheck['reason'] } | null {
    let earliest: JobRetryCheck | null = null;
    for (const check of checks) {
        if (earliest === null || check.until < earliest.until) earliest = check;
    }
    return earliest ? { at: Math.max(retryCheckAt(earliest), recheckAt), reason: earliest.reason } : null;
}
