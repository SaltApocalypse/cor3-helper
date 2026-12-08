/**
 * Auto Expedition pause/retry policy.
 *
 * Temporary mercenary availability and network failures pause the automation
 * instead of turning the user's switch off. Mercenaries recover in about an
 * hour, so the long backoff is capped at 20 minutes.
 */

import { isTransientGameFailure } from '../automation/failure.js';

export const EXPEDITION_PAUSE_DELAYS_MS = [
    5 * 60_000,
    10 * 60_000,
    20 * 60_000,
] as const;

/** Quick retries before a network failure becomes a long pause. */
export const EXPEDITION_NETWORK_RETRY_DELAYS_MS = [
    30_000,
    60_000,
    2 * 60_000,
] as const;

export const EXPEDITION_PAUSE_MAX_ATTEMPTS = EXPEDITION_PAUSE_DELAYS_MS.length;

export interface ExpeditionPauseNotice {
    readonly at: number;
    readonly reason: string;
    readonly nextAt: number;
    readonly attempt: number;
}

export function nextPauseAttempt(previous: number): number {
    const value = Number.isFinite(previous) ? Math.floor(previous) : 0;
    return Math.max(0, value) + 1;
}

/** 5, 10, 20 minutes; attempts beyond the table keep the 20-minute cap. */
export function pauseDelayMs(attempt: number): number {
    const index = Math.min(
        Math.max(0, Math.floor(attempt) - 1),
        EXPEDITION_PAUSE_DELAYS_MS.length - 1,
    );
    return EXPEDITION_PAUSE_DELAYS_MS[index] ?? EXPEDITION_PAUSE_DELAYS_MS[EXPEDITION_PAUSE_DELAYS_MS.length - 1]!;
}

export function isExpeditionConnectionError(message: string | null | undefined): boolean {
    return !!message && /Could not establish connection|Receiving end does not exist|NO_COR3_TAB|No game WebSocket|GAME_NO_SOCKET|AUTH_REQUIRED|AUTH_EXPIRED/i.test(message);
}

/** Network-only failures are worth retrying; business/config errors are not. */
export function isTransientExpeditionFailure(message: string | null | undefined): boolean {
    if (!message) return false;
    return isExpeditionConnectionError(message)
        || isTransientGameFailure('', message)
        || /rate[\s-]?limit|too many requests|busy|processing|try again|dropped queued command/i.test(message);
}
