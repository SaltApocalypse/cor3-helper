import { z } from 'zod';

/**
 * Boundary contract for the read-only Community Fork Directory.
 *
 * The remote JSON is untrusted data. The rules mirror the Phase 1 registry
 * validator, but live here so the extension can validate at the bridge
 * boundary without importing the dependency-free GitHub Actions script.
 */

const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const GITHUB_OWNER = '[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?';
const GITHUB_REPO = '[A-Za-z0-9_.-]+';
const REPOSITORY_PATTERN = new RegExp(`^https://github\\.com/(${GITHUB_OWNER})/(${GITHUB_REPO})(?:\\.git)?/?$`);
const RELEASES_PATTERN = new RegExp(`^https://github\\.com/(${GITHUB_OWNER})/(${GITHUB_REPO})(?:\\.git)?/releases/?$`);

const MAX_ID_LENGTH = 64;
const MAX_BRANCH_LENGTH = 100;
const MAX_MAINTAINER_LENGTH = 80;
const MAX_URL_LENGTH = 300;
const MAX_FEATURE_LENGTH = 240;

interface GitHubRef {
    readonly owner: string;
    readonly repo: string;
}

function isValidDate(value: string): boolean {
    if (!DATE_PATTERN.test(value)) return false;
    const [yearText, monthText, dayText] = value.split('-');
    const year = Number(yearText);
    const month = Number(monthText);
    const day = Number(dayText);
    if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
        return false;
    }
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function toGitHubRef(owner: string | undefined, repo: string | undefined): GitHubRef | null {
    if (!owner || !repo) return null;
    const normalizedRepo = repo.endsWith('.git') ? repo.slice(0, -4) : repo;
    if (normalizedRepo.length === 0 || normalizedRepo === '.' || normalizedRepo === '..') {
        return null;
    }
    if (owner.length > 39 || normalizedRepo.length > 100) return null;
    return {
        owner: owner.toLowerCase(),
        repo: normalizedRepo.toLowerCase(),
    };
}

function parseGitHubRepository(value: string): GitHubRef | null {
    const match = REPOSITORY_PATTERN.exec(value);
    if (!match) return null;
    return toGitHubRef(match[1], match[2]);
}

function parseGitHubReleases(value: string): GitHubRef | null {
    const match = RELEASES_PATTERN.exec(value);
    if (!match) return null;
    return toGitHubRef(match[1], match[2]);
}

function trimmedString(max: number): z.ZodString {
    return z
        .string()
        .min(1)
        .max(max)
        .refine((value) => value.trim() === value, {
            message: 'must not have leading or trailing whitespace',
        });
}

const communityProjectShape = z
    .object({
        id: trimmedString(MAX_ID_LENGTH).regex(ID_PATTERN, {
            message: 'must be a lowercase slug using single hyphens',
        }),
        branch: trimmedString(MAX_BRANCH_LENGTH),
        maintainer: trimmedString(MAX_MAINTAINER_LENGTH),
        repository: trimmedString(MAX_URL_LENGTH).refine((value) => parseGitHubRepository(value) !== null, {
            message: 'must be a GitHub repository URL',
        }),
        releases: trimmedString(MAX_URL_LENGTH).refine((value) => parseGitHubReleases(value) !== null, {
            message: 'must be a GitHub Releases URL',
        }),
        features: z.array(trimmedString(MAX_FEATURE_LENGTH)).min(1, {
            message: 'must contain at least one feature',
        }),
        lastUpdated: z
            .string()
            .regex(DATE_PATTERN, { message: 'must be YYYY-MM-DD' })
            .refine(isValidDate, { message: 'must be a real calendar date' }),
    })
    .strict();

export const communityProjectSchema = communityProjectShape.superRefine((project, ctx) => {
    const repository = parseGitHubRepository(project.repository);
    const releases = parseGitHubReleases(project.releases);
    if (
        repository !== null &&
        releases !== null &&
        (repository.owner !== releases.owner || repository.repo !== releases.repo)
    ) {
        ctx.addIssue({
            code: 'custom',
            path: ['releases'],
            message: 'must match the repository',
        });
    }
});

export const communityRegistrySchema = z
    .object({
        projects: z.array(communityProjectSchema),
    })
    .strict()
    .superRefine((registry, ctx) => {
        const seen = new Map<string, number>();
        registry.projects.forEach((project, index) => {
            const firstIndex = seen.get(project.id);
            if (firstIndex !== undefined) {
                ctx.addIssue({
                    code: 'custom',
                    path: ['projects', index, 'id'],
                    message: `duplicate id "${project.id}" (already used by projects[${firstIndex}])`,
                });
                return;
            }
            seen.set(project.id, index);
        });
    });

export const communityRegistryCacheSchema = z
    .object({
        projects: z.array(communityProjectSchema),
        fetchedAt: z.number().int().nonnegative(),
    })
    .strict();

export const communityRegistryWarningSchema = z
    .object({
        code: z.string().min(1),
        message: z.string().min(1),
    })
    .strict();

export const communityRegistryViewSchema = z
    .object({
        projects: z.array(communityProjectSchema),
        source: z.enum(['network', 'cache']),
        fetchedAt: z.number().int().nonnegative(),
        checkedAt: z.number().int().nonnegative(),
        stale: z.boolean(),
        warning: communityRegistryWarningSchema.nullable(),
    })
    .strict();

export type CommunityProject = z.infer<typeof communityProjectSchema>;
export type CommunityRegistry = z.infer<typeof communityRegistrySchema>;
export type CommunityRegistryCache = z.infer<typeof communityRegistryCacheSchema>;
export type CommunityRegistryWarning = z.infer<typeof communityRegistryWarningSchema>;
export type CommunityRegistryView = z.infer<typeof communityRegistryViewSchema>;
