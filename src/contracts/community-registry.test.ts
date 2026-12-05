import { describe, expect, it } from 'vitest';
import {
    communityRegistryCacheSchema,
    communityRegistrySchema,
    communityRegistryViewSchema,
} from './community-registry.js';

const project = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    id: 'salta-fork',
    branch: 'v2',
    maintainer: 'SaltApocalypse',
    repository: 'https://github.com/SaltApocalypse/cor3-helper',
    releases: 'https://github.com/SaltApocalypse/cor3-helper/releases',
    features: ['Feature one.', 'Feature two.'],
    lastUpdated: '2026-12-06',
    ...overrides,
});

function registry(...projects: Record<string, unknown>[]) {
    return { projects };
}

function issueText(result: ReturnType<typeof communityRegistrySchema.safeParse>): string {
    if (result.success) return '';
    return result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('\n');
}

describe('community registry contract', () => {
    it('accepts the initial registry shape', () => {
        const result = communityRegistrySchema.safeParse(registry(project()));
        expect(result.success).toBe(true);
    });

    it('accepts an empty projects array', () => {
        const result = communityRegistrySchema.safeParse({ projects: [] });
        expect(result.success).toBe(true);
    });

    it('rejects duplicate ids', () => {
        const result = communityRegistrySchema.safeParse(registry(project(), project()));
        expect(result.success).toBe(false);
        expect(issueText(result)).toContain('duplicate id "salta-fork"');
    });

    it('rejects missing fields', () => {
        const incomplete = project();
        delete incomplete.branch;
        const result = communityRegistrySchema.safeParse(registry(incomplete));
        expect(result.success).toBe(false);
        expect(issueText(result)).toContain('branch');
    });

    it('rejects unknown project fields', () => {
        const result = communityRegistrySchema.safeParse(registry(project({ category: 'automation' })));
        expect(result.success).toBe(false);
        expect(issueText(result)).toContain('Unrecognized key');
    });

    it('rejects unknown root fields', () => {
        const result = communityRegistrySchema.safeParse({ projects: [], version: 1 });
        expect(result.success).toBe(false);
        expect(issueText(result)).toContain('Unrecognized key');
    });

    it('rejects non-GitHub repository URLs', () => {
        const result = communityRegistrySchema.safeParse(
            registry(
                project({
                    repository: 'https://gitlab.com/owner/repo',
                }),
            ),
        );
        expect(result.success).toBe(false);
        expect(issueText(result)).toContain('repository');
    });

    it('rejects releases that do not match the repository', () => {
        const result = communityRegistrySchema.safeParse(
            registry(
                project({
                    releases: 'https://github.com/owner/other/releases',
                }),
            ),
        );
        expect(result.success).toBe(false);
        expect(issueText(result)).toContain('must match the repository');
    });

    it('rejects releases URLs with a tag path', () => {
        const result = communityRegistrySchema.safeParse(
            registry(
                project({
                    releases: 'https://github.com/SaltApocalypse/cor3-helper/releases/tag/v2',
                }),
            ),
        );
        expect(result.success).toBe(false);
        expect(issueText(result)).toContain('releases');
    });

    it('accepts case-insensitive repository and releases matches', () => {
        const result = communityRegistrySchema.safeParse(
            registry(
                project({
                    repository: 'https://github.com/saltapocalypse/COR3-helper',
                    releases: 'https://github.com/SaltApocalypse/cor3-helper/releases',
                }),
            ),
        );
        expect(result.success).toBe(true);
    });

    it('accepts .git and trailing-slash URL variants', () => {
        const result = communityRegistrySchema.safeParse(
            registry(
                project({
                    repository: 'https://github.com/owner/repo.git',
                    releases: 'https://github.com/owner/repo/releases',
                }),
                project({
                    id: 'second',
                    repository: 'https://github.com/owner/repo/',
                    releases: 'https://github.com/owner/repo/releases/',
                }),
            ),
        );
        expect(result.success).toBe(true);
    });

    it('accepts one or more feature entries', () => {
        for (const features of [
            ['One.'],
            ['One.', 'Two.'],
            ['One.', 'Two.', 'Three.'],
            ['One.', 'Two.', 'Three.', 'Four.', 'Five.'],
        ]) {
            const result = communityRegistrySchema.safeParse(registry(project({ features })));
            expect(result.success).toBe(true);
        }
    });

    it('rejects an empty features array', () => {
        const result = communityRegistrySchema.safeParse(registry(project({ features: [] })));
        expect(result.success).toBe(false);
        expect(issueText(result)).toContain('at least one');
    });

    it('rejects empty feature strings', () => {
        const result = communityRegistrySchema.safeParse(registry(project({ features: ['One.', '   '] })));
        expect(result.success).toBe(false);
        expect(issueText(result)).toContain('whitespace');
    });

    it('rejects invalid calendar dates', () => {
        for (const value of ['2026-2-1', '2026-02-30', '2026-13-01', 'not-a-date', '0000-01-01']) {
            const result = communityRegistrySchema.safeParse(registry(project({ lastUpdated: value })));
            expect(result.success).toBe(false);
        }
    });

    it('rejects invalid ids', () => {
        for (const id of ['My-Fork', 'my_fork', 'my--fork', '-my-fork', 'my-fork-']) {
            const result = communityRegistrySchema.safeParse(registry(project({ id })));
            expect(result.success).toBe(false);
        }
    });
});

describe('community registry cache and view contracts', () => {
    it('accepts a validated cache', () => {
        const result = communityRegistryCacheSchema.safeParse({
            projects: [project()],
            fetchedAt: 123,
        });
        expect(result.success).toBe(true);
    });

    it('rejects a cache with an invalid project', () => {
        const result = communityRegistryCacheSchema.safeParse({
            projects: [project({ repository: 'javascript:alert(1)' })],
            fetchedAt: 123,
        });
        expect(result.success).toBe(false);
    });

    it('accepts a network view', () => {
        const result = communityRegistryViewSchema.safeParse({
            projects: [project()],
            source: 'network',
            fetchedAt: 123,
            checkedAt: 124,
            stale: false,
            warning: null,
        });
        expect(result.success).toBe(true);
    });

    it('accepts a cached view with a warning', () => {
        const result = communityRegistryViewSchema.safeParse({
            projects: [project()],
            source: 'cache',
            fetchedAt: 123,
            checkedAt: 124,
            stale: true,
            warning: { code: 'HTTP_ERROR', message: 'HTTP 500' },
        });
        expect(result.success).toBe(true);
    });

    it('rejects an unknown view source and unknown fields', () => {
        const badSource = communityRegistryViewSchema.safeParse({
            projects: [],
            source: 'remote',
            fetchedAt: 1,
            checkedAt: 2,
            stale: false,
            warning: null,
        });
        expect(badSource.success).toBe(false);

        const extra = communityRegistryViewSchema.safeParse({
            projects: [],
            source: 'network',
            fetchedAt: 1,
            checkedAt: 2,
            stale: false,
            warning: null,
            extra: true,
        });
        expect(extra.success).toBe(false);
    });
});
