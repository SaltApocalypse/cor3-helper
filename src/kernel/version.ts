/**
 * Version label helpers.
 *
 * Local development artifacts append the build counter to the release label
 * (`2.0.5-salta.274`). Older artifacts could therefore carry two counters when
 * the manifest and the bundle were built at different times
 * (`2.0.5-salta.272.270`). Displays keep a single counter: the newest one.
 */

const RELEASE_LABEL = /^(\d+\.\d+\.\d+(?:-[^.]+)?)((?:\.\d+)*)$/;

/** Strip trailing build counters from a release label. */
export function splitVersionBuild(versionName: string): {
    readonly base: string;
    readonly build: number | null;
} {
    const match = RELEASE_LABEL.exec(versionName);
    if (!match?.[1]) return { base: versionName, build: null };
    const counters = (match[2] ?? '')
        .split('.')
        .filter((entry) => entry.length > 0)
        .map((entry) => Number(entry))
        .filter((entry) => Number.isFinite(entry));
    return {
        base: match[1],
        build: counters.length > 0 ? Math.max(...counters) : null,
    };
}

/** Build counter already embedded in a manifest `version_name`, if any. */
export function buildNumberFromVersionName(versionName: string | null | undefined): string | null {
    if (!versionName) return null;
    const { build } = splitVersionBuild(versionName);
    return build === null ? null : String(build);
}

/**
 * Returns a display version with exactly one build counter (the newest one).
 * A release label without a counter keeps the bundle build number.
 */
export function mergeBuildNumber(versionName: string | null, build: string | number | null): string {
    if (!versionName) return '2.0';
    const { base, build: embedded } = splitVersionBuild(versionName);
    const incoming = typeof build === 'string' ? Number(build) : build;
    const candidates = [embedded, Number.isFinite(incoming ?? Number.NaN) ? incoming : null]
        .filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
    if (candidates.length === 0) return base;
    return `${base}.${Math.max(...candidates)}`;
}

/**
 * Ordering helpers used by both the update checker and the installer, so the two
 * never disagree about whether a release is newer.
 */

export interface ParsedVersion {
    readonly base: readonly number[];
    readonly suffix: string;
    readonly build: number | null;
}

export function normalizeVersion(value: string): string {
    return value.trim().replace(/^v/i, '');
}

export function isValidVersion(value: string): boolean {
    return /^\d+(?:\.\d+)*(?:-[A-Za-z0-9._-]+)*$/.test(normalizeVersion(value));
}

export function parseVersion(value: string): ParsedVersion {
    const cleaned = normalizeVersion(value);
    const match = cleaned.match(/^(\d+(?:\.\d+)*)(?:-(.+))?$/);
    const base = match?.[1]?.split('.').map((part) => Number(part) || 0) ?? [0];
    const suffix = match?.[2] ?? '';
    const buildMatch = suffix.match(/^(.*?)(\d+)$/);
    return {
        base,
        suffix: buildMatch?.[1] ?? suffix,
        build: buildMatch ? Number(buildMatch[2]) : null,
    };
}

/** Positive when `left` is newer than `right`. */
export function compareVersions(left: string, right: string): number {
    const a = parseVersion(left);
    const b = parseVersion(right);
    const length = Math.max(a.base.length, b.base.length);
    for (let index = 0; index < length; index += 1) {
        const diff = (a.base[index] ?? 0) - (b.base[index] ?? 0);
        if (diff !== 0) return diff;
    }
    if (a.suffix !== b.suffix) return a.suffix.localeCompare(b.suffix);
    if (a.build !== b.build) {
        if (a.build === null) return b.build === null ? 0 : -1;
        if (b.build === null) return 1;
        return a.build - b.build;
    }
    return 0;
}

/** Strictly newer. Equal or older is refused so a downgrade cannot be forced. */
export function isVersionNewer(candidate: string, current: string): boolean {
    return compareVersions(candidate, current) > 0;
}
