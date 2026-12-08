import { describe, expect, it } from 'vitest';
import { isTransientGameFailure } from './failure.js';

describe('isTransientGameFailure', () => {
    const cases: ReadonlyArray<readonly [string, string, boolean]> = [
        ['GAME_NO_SOCKET', 'No game WebSocket is available', true],
        ['NO_COR3_TAB', 'No cor3.gg tab found', true],
        ['GAME_TIMEOUT', 'Timed out waiting for drone view', true],
        ['MAIL_TIMEOUT', 'timed out', true],
        ['EXPEDITION_FAILED', 'Could not establish connection. Receiving end does not exist.', true],
        ['BRIDGE_TIMEOUT', 'bridge request timed out', true],
        ['', 'market-not-reachable', true],
        ['', 'rate limit exceeded, try again later', true],
        // Business rejections must never be retried as transport noise.
        ['DRONE_FAILED', 'Drone is destroyed', false],
        ['MAIL_FAILED', 'stash is full', false],
        ['JOB_ACTION_FAILED', 'Job is already completed', false],
        ['', 'not enough credits', false],
        ['INVALID_JOB', 'Unknown job', false],
    ];

    for (const [code, message, expected] of cases) {
        it(`${expected ? 'retries' : 'does not retry'} ${code || '(no code)'} / ${message}`, () => {
            expect(isTransientGameFailure(code, message)).toBe(expected);
        });
    }

    it('treats a missing code or message as non-transient', () => {
        expect(isTransientGameFailure(null, null)).toBe(false);
        expect(isTransientGameFailure(undefined, undefined)).toBe(false);
        expect(isTransientGameFailure('', '')).toBe(false);
    });
});
