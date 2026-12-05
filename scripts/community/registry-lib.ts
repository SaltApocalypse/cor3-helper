/**
 * Community registry validation and `lastUpdated` helpers.
 *
 * This module is intentionally dependency-free. It runs through Node's native
 * TypeScript support in CI and through the contributor-facing npm scripts.
 *
 * The registry is data only. Nothing in this module evaluates registry values.
 */

export interface RegistryProject {
    readonly id: string;
    readonly branch: string;
    readonly maintainer: string;
    readonly repository: string;
    readonly releases: string;
    readonly features: readonly string[];
    readonly lastUpdated: string;
}

export interface Registry {
    readonly projects: readonly RegistryProject[];
}

export interface ValidateOptions {
    readonly base?: Registry | null;
    readonly allowUpdatedDates?: boolean;
}

export interface ValidationResult {
    readonly registry: Registry | null;
    readonly errors: readonly string[];
}

export interface UpdateResult {
    readonly registry: Registry;
    readonly changed: boolean;
    readonly changedIds: readonly string[];
}

export const PROJECT_FIELDS = [
    'id',
    'branch',
    'maintainer',
    'repository',
    'releases',
    'features',
    'lastUpdated',
] as const;

const PROJECT_FIELD_SET = new Set<string>(PROJECT_FIELDS);
const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const GITHUB_OWNER = '[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?';
const GITHUB_REPO = '[A-Za-z0-9_.-]+';
const REPOSITORY_PATTERN = new RegExp(
    `^https://github\\.com/(${GITHUB_OWNER})/(${GITHUB_REPO})(?:\\.git)?/?$`,
);
const RELEASES_PATTERN = new RegExp(
    `^https://github\\.com/(${GITHUB_OWNER})/(${GITHUB_REPO})(?:\\.git)?/releases/?$`,
);

const MAX_ID_LENGTH = 64;
const MAX_BRANCH_LENGTH = 100;
const MAX_MAINTAINER_LENGTH = 80;
const MAX_URL_LENGTH = 300;
const MAX_FEATURE_LENGTH = 240;

interface GitHubRef {
    readonly owner: string;
    readonly repo: string;
}

interface StringRule {
    readonly max?: number;
    readonly pattern?: RegExp;
    readonly patternHint?: string;
}

export class RegistryValidationError extends Error {
    readonly errors: readonly string[];

    constructor(errors: readonly string[]) {
        super(errors.join('\n'));
        this.name = 'RegistryValidationError';
        this.errors = errors;
    }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toGitHubRef(owner: string | undefined, repo: string | undefined): GitHubRef | null {
    if (!owner || !repo) return null;
    const withoutGitSuffix = repo.endsWith('.git') ? repo.slice(0, -4) : repo;
    if (withoutGitSuffix.length === 0 || withoutGitSuffix === '.' || withoutGitSuffix === '..') {
        return null;
    }
    if (owner.length > 39 || withoutGitSuffix.length > 100) return null;
    return {
        owner: owner.toLowerCase(),
        repo: withoutGitSuffix.toLowerCase(),
    };
}

function parseGitHubRepository(url: string): GitHubRef | null {
    const match = REPOSITORY_PATTERN.exec(url);
    if (!match) return null;
    return toGitHubRef(match[1], match[2]);
}

function parseGitHubReleases(url: string): GitHubRef | null {
    const match = RELEASES_PATTERN.exec(url);
    if (!match) return null;
    return toGitHubRef(match[1], match[2]);
}

export function isValidDate(value: string): boolean {
    if (!DATE_PATTERN.test(value)) return false;
    const parts = value.split('-');
    const year = Number(parts[0]);
    const month = Number(parts[1]);
    const day = Number(parts[2]);
    if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
        return false;
    }
    const date = new Date(Date.UTC(year, month - 1, day));
    return (
        date.getUTCFullYear() === year
        && date.getUTCMonth() === month - 1
        && date.getUTCDate() === day
    );
}

export function todayUtc(now: Date = new Date()): string {
    return now.toISOString().slice(0, 10);
}

function readString(
    value: unknown,
    label: string,
    errors: string[],
    rule: StringRule = {},
): string | null {
    if (typeof value !== 'string') {
        errors.push(`${label}: expected a string`);
        return null;
    }
    if (value.length === 0) {
        errors.push(`${label}: must not be empty`);
        return null;
    }
    if (value.trim() !== value) {
        errors.push(`${label}: must not have leading or trailing whitespace`);
        return null;
    }
    if (rule.max !== undefined && value.length > rule.max) {
        errors.push(`${label}: must be at most ${rule.max} characters`);
        return null;
    }
    if (rule.pattern && !rule.pattern.test(value)) {
        errors.push(`${label}: must use ${rule.patternHint ?? rule.pattern.source}`);
        return null;
    }
    return value;
}

function readFeatures(value: unknown, label: string, errors: string[]): string[] | null {
    if (!Array.isArray(value)) {
        errors.push(`${label}: expected an array of one or more strings`);
        return null;
    }
    if (value.length === 0) {
        errors.push(`${label}: must contain at least one entry`);
        return null;
    }
    const features: string[] = [];
    value.forEach((entry, index) => {
        const feature = readString(entry, `${label}[${index}]`, errors, {
            max: MAX_FEATURE_LENGTH,
        });
        if (feature !== null) features.push(feature);
    });
    return features.length === value.length ? features : null;
}

function stableStringify(value: unknown): string {
    if (Array.isArray(value)) {
        return `[${value.map(stableStringify).join(',')}]`;
    }
    if (isPlainObject(value)) {
        const keys = Object.keys(value).sort();
        const entries = keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`);
        return `{${entries.join(',')}}`;
    }
    return JSON.stringify(value) ?? 'null';
}

export function projectContentKey(project: RegistryProject): string {
    return stableStringify({
        id: project.id,
        branch: project.branch,
        maintainer: project.maintainer,
        repository: project.repository,
        releases: project.releases,
        features: project.features,
    });
}

function canonicalProject(project: RegistryProject): RegistryProject {
    return {
        id: project.id,
        branch: project.branch,
        maintainer: project.maintainer,
        repository: project.repository,
        releases: project.releases,
        features: [...project.features],
        lastUpdated: project.lastUpdated,
    };
}

export function parseRegistryJson(text: string): unknown {
    try {
        return JSON.parse(text) as unknown;
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new RegistryValidationError([`invalid JSON: ${message}`]);
    }
}

export function validateRegistry(
    raw: unknown,
    options: ValidateOptions = {},
): ValidationResult {
    const errors: string[] = [];
    if (!isPlainObject(raw)) {
        return { registry: null, errors: ['root: expected a JSON object'] };
    }

    for (const key of Object.keys(raw)) {
        if (key !== 'projects') {
            errors.push(`root: unknown field "${key}" (only "projects" is allowed)`);
        }
    }

    if (!Array.isArray(raw.projects)) {
        errors.push('root.projects: expected an array');
        return { registry: null, errors };
    }

    const projects: RegistryProject[] = [];
    const seenIds = new Map<string, number>();

    raw.projects.forEach((entry, index) => {
        const prefix = `projects[${index}]`;
        if (!isPlainObject(entry)) {
            errors.push(`${prefix}: expected an object`);
            return;
        }

        for (const key of Object.keys(entry)) {
            if (!PROJECT_FIELD_SET.has(key)) {
                errors.push(`${prefix}: unknown field "${key}"`);
            }
        }
        for (const field of PROJECT_FIELDS) {
            if (!(field in entry)) {
                errors.push(`${prefix}.${field}: required field is missing`);
            }
        }

        const id = readString(entry.id, `${prefix}.id`, errors, {
            max: MAX_ID_LENGTH,
            pattern: ID_PATTERN,
            patternHint: 'lowercase letters, digits and single hyphens (for example "my-fork")',
        });
        const branch = readString(entry.branch, `${prefix}.branch`, errors, {
            max: MAX_BRANCH_LENGTH,
        });
        const maintainer = readString(entry.maintainer, `${prefix}.maintainer`, errors, {
            max: MAX_MAINTAINER_LENGTH,
        });
        const repository = readString(entry.repository, `${prefix}.repository`, errors, {
            max: MAX_URL_LENGTH,
        });
        const releases = readString(entry.releases, `${prefix}.releases`, errors, {
            max: MAX_URL_LENGTH,
        });
        const features = readFeatures(entry.features, `${prefix}.features`, errors);
        const lastUpdated = readString(entry.lastUpdated, `${prefix}.lastUpdated`, errors, {
            pattern: DATE_PATTERN,
            patternHint: 'YYYY-MM-DD',
        });

        if (lastUpdated !== null && !isValidDate(lastUpdated)) {
            errors.push(`${prefix}.lastUpdated: must be a real calendar date in YYYY-MM-DD format`);
        }

        let repositoryRef: GitHubRef | null = null;
        if (repository !== null) {
            repositoryRef = parseGitHubRepository(repository);
            if (repositoryRef === null) {
                errors.push(
                    `${prefix}.repository: must be a GitHub repository URL `
                    + '(https://github.com/<owner>/<repo>)',
                );
            }
        }

        if (releases !== null) {
            const releasesRef = parseGitHubReleases(releases);
            if (releasesRef === null) {
                errors.push(
                    `${prefix}.releases: must be a GitHub Releases URL `
                    + '(https://github.com/<owner>/<repo>/releases)',
                );
            } else if (
                repositoryRef !== null
                && (
                    releasesRef.owner !== repositoryRef.owner
                    || releasesRef.repo !== repositoryRef.repo
                )
            ) {
                errors.push(
                    `${prefix}.releases: must match the repository `
                    + `(expected https://github.com/${repositoryRef.owner}/${repositoryRef.repo}/releases)`,
                );
            }
        }

        if (id !== null) {
            const firstIndex = seenIds.get(id);
            if (firstIndex !== undefined) {
                errors.push(
                    `${prefix}.id: duplicate id "${id}" (already used by projects[${firstIndex}])`,
                );
            } else {
                seenIds.set(id, index);
            }
        }

        if (
            id !== null
            && branch !== null
            && maintainer !== null
            && repository !== null
            && releases !== null
            && features !== null
            && lastUpdated !== null
        ) {
            projects.push({ id, branch, maintainer, repository, releases, features, lastUpdated });
        }
    });

    if (options.base) {
        const baseById = new Map(options.base.projects.map((project) => [project.id, project]));
        for (const [index, project] of projects.entries()) {
            const baseProject = baseById.get(project.id);
            if (!baseProject) continue;
            if (
                options.allowUpdatedDates
                && projectContentKey(baseProject) !== projectContentKey(project)
            ) {
                continue;
            }
            if (project.lastUpdated !== baseProject.lastUpdated) {
                errors.push(
                    `projects[${index}].lastUpdated: must not be changed for an existing entry `
                    + `(base: ${baseProject.lastUpdated}); it is updated automatically after merge`,
                );
            }
        }
    }

    return {
        registry: errors.length === 0 ? { projects } : null,
        errors,
    };
}

export function applyLastUpdated(
    registry: Registry,
    base: Registry | null,
    today: string,
): UpdateResult {
    const baseById = new Map((base?.projects ?? []).map((project) => [project.id, project]));
    const changedIds: string[] = [];
    const projects = registry.projects.map((project) => {
        const baseProject = baseById.get(project.id);
        const contentChanged = !baseProject
            || projectContentKey(baseProject) !== projectContentKey(project);
        const nextLastUpdated = contentChanged ? today : baseProject.lastUpdated;
        if (nextLastUpdated !== project.lastUpdated) changedIds.push(project.id);
        return canonicalProject({ ...project, lastUpdated: nextLastUpdated });
    });
    return {
        registry: { projects },
        changed: changedIds.length > 0,
        changedIds,
    };
}

export function serializeRegistry(registry: Registry): string {
    const output = {
        projects: registry.projects.map(canonicalProject),
    };
    return `${JSON.stringify(output, null, 2)}\n`;
}
