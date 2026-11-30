/**
 * The game accepted a job but never created the file/log/IP the job needs.
 * Such a job cannot be completed, so it must not be treated as an ambiguous
 * Complete result and must not be retried.
 */
const SERVER_TARGET_MISSING = /(?:job|file|log|ip|target)[^]{0,60}(?:not found|does not exist|no such|missing|unavailable)|\bno\s+target\s+(?:file|log|ip|job)\b|\bmissing\s+(?:target\s+)?(?:file|log|ip|job)\b/i;

export function isServerTargetMissingMessage(message: string): boolean {
    return SERVER_TARGET_MISSING.test(message);
}
