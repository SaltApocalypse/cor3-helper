/**
 * Deterministic local-time formatting. The UI used to rely on
 * `toLocaleTimeString()` / `toLocaleString()`, which follows the browser
 * locale and can render 上午/下午 (12-hour) in Chinese locales. Logs and
 * timestamps must stay 24-hour regardless of the browser locale.
 */

const pad = (value: number): string => String(value).padStart(2, '0');

function asDate(value: number | Date | string): Date {
    return value instanceof Date ? value : new Date(value);
}

/** `HH:MM:SS`, 24-hour local time. */
export function formatClock(value: number | Date | string): string {
    const date = asDate(value);
    return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** `HH:MM` (or `HH:MM:SS` when `withSeconds` is true), 24-hour local time. */
export function formatTime(value: number | Date | string, withSeconds = false): string {
    const date = asDate(value);
    return withSeconds
        ? `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
        : `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** `YYYY/MM/DD HH:MM:SS`, 24-hour local time. */
export function formatDateTime(value: number | Date | string): string {
    const date = asDate(value);
    return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${formatClock(date)}`;
}
