import { describe, expect, it } from 'vitest';
import { formatClock, formatDateTime, formatTime } from './time-format.js';

describe('time format', () => {
    it('uses 24-hour local time without AM/PM', () => {
        const date = new Date(2026, 11, 1, 1, 5, 7);
        expect(formatClock(date)).toBe('01:05:07');
        expect(formatTime(date)).toBe('01:05');
        expect(formatTime(date, true)).toBe('01:05:07');
        expect(formatDateTime(date)).toBe('2026/12/01 01:05:07');
    });

    it('formats afternoon hours as 13-23', () => {
        const date = new Date(2026, 11, 1, 13, 5, 7);
        expect(formatClock(date)).toBe('13:05:07');
        expect(formatDateTime(date)).toBe('2026/12/01 13:05:07');
    });
});
