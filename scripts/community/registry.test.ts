import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    RegistryValidationError,
    applyLastUpdated,
    isValidDate,
    parseRegistryJson,
    serializeRegistry,
    validateRegistry,
} from './registry-lib.ts';
import type { Registry, RegistryProject } from './registry-lib.ts';

function project(overrides: Partial<RegistryProject> = {}): RegistryProject {
    return {
        id: 'salta-fork',
        branch: 'v2',
        maintainer: 'SaltApocalypse',
        repository: 'https://github.com/SaltApocalypse/cor3-helper',
        releases: 'https://github.com/SaltApocalypse/cor3-helper/releases',
        features: ['Feature one.', 'Feature two.'],
        lastUpdated: '2026-12-06',
        ...overrides,
    };
}

function registry(...projects: RegistryProject[]): Registry {
    return { projects };
}

function errorsOf(raw: unknown, base: Registry | null = null): readonly string[] {
    return validateRegistry(raw, base ? { base } : {}).errors;
}

function errorText(errors: readonly string[]): string {
    return errors.join('\n');
}

test('accepts the initial registry shape', () => {
    const result = validateRegistry({ projects: [project()] });
    assert.deepEqual(result.errors, []);
    assert.equal(result.registry?.projects.length, 1);
});

test('accepts an empty projects array', () => {
    const result = validateRegistry({ projects: [] });
    assert.deepEqual(result.errors, []);
    assert.equal(result.registry?.projects.length, 0);
});

test('rejects duplicate ids', () => {
    const errors = errorsOf({
        projects: [project({ id: 'same' }), project({ id: 'same' })],
    });
    assert.match(errorText(errors), /duplicate id "same"/);
});

test('rejects non-GitHub repository URLs', () => {
    const errors = errorsOf({
        projects: [project({ repository: 'https://gitlab.com/owner/repo' })],
    });
    assert.match(errorText(errors), /repository: must be a GitHub repository URL/);
});

test('rejects repository URLs with extra path segments', () => {
    const errors = errorsOf({
        projects: [project({ repository: 'https://github.com/owner/repo/tree/v2' })],
    });
    assert.match(errorText(errors), /repository: must be a GitHub repository URL/);
});

test('rejects releases URLs that do not match the repository', () => {
    const errors = errorsOf({
        projects: [
            project({
                repository: 'https://github.com/owner/repo',
                releases: 'https://github.com/owner/other/releases',
            }),
        ],
    });
    assert.match(errorText(errors), /releases: must match the repository/);
});

test('rejects releases URLs with a tag path', () => {
    const errors = errorsOf({
        projects: [
            project({
                releases: 'https://github.com/SaltApocalypse/cor3-helper/releases/tag/v2.0.18',
            }),
        ],
    });
    assert.match(errorText(errors), /releases: must be a GitHub Releases URL/);
});

test('accepts case-insensitive repository and releases matches', () => {
    const errors = errorsOf({
        projects: [
            project({
                repository: 'https://github.com/saltapocalypse/COR3-helper',
                releases: 'https://github.com/SaltApocalypse/cor3-helper/releases',
            }),
        ],
    });
    assert.deepEqual(errors, []);
});

test('accepts repository URLs with .git or a trailing slash', () => {
    const errors = errorsOf({
        projects: [
            project({
                repository: 'https://github.com/owner/repo.git',
                releases: 'https://github.com/owner/repo/releases',
            }),
            project({
                id: 'second',
                repository: 'https://github.com/owner/repo/',
                releases: 'https://github.com/owner/repo/releases/',
            }),
        ],
    });
    assert.deepEqual(errors, []);
});

test('accepts one or more feature entries', () => {
    for (const features of [
        ['Only one.'],
        ['One.', 'Two.'],
        ['One.', 'Two.', 'Three.'],
        ['One.', 'Two.', 'Three.', 'Four.', 'Five.'],
    ]) {
        const errors = errorsOf({ projects: [project({ features })] });
        assert.deepEqual(errors, []);
    }
});

test('rejects an empty features array', () => {
    const errors = errorsOf({ projects: [project({ features: [] })] });
    assert.match(errorText(errors), /must contain at least one entry/);
});

test('rejects empty feature strings', () => {
    const errors = errorsOf({ projects: [project({ features: ['One.', '   '] })] });
    assert.match(errorText(errors), /features\[1\]: must not be empty|whitespace/);
});

test('rejects missing required fields', () => {
    const incomplete = { ...project() } as Record<string, unknown>;
    delete incomplete.branch;
    const errors = errorsOf({ projects: [incomplete] });
    assert.match(errorText(errors), /branch: required field is missing/);
});

test('rejects unknown project fields', () => {
    const errors = errorsOf({
        projects: [{ ...project(), category: 'automation' }],
    });
    assert.match(errorText(errors), /unknown field "category"/);
});

test('rejects unknown root fields', () => {
    const errors = errorsOf({ projects: [], version: 1 });
    assert.match(errorText(errors), /root: unknown field "version"/);
});

test('rejects invalid calendar dates', () => {
    for (const value of ['2026-2-1', '2026-02-30', '2026-13-01', 'not-a-date', '0000-01-01']) {
        assert.equal(isValidDate(value), false, value);
        const errors = errorsOf({ projects: [project({ lastUpdated: value })] });
        assert.ok(errors.length > 0, value);
    }
});

test('accepts valid calendar dates', () => {
    for (const value of ['2026-01-01', '2026-02-28', '2024-02-29', '2026-12-06']) {
        assert.equal(isValidDate(value), true, value);
    }
});

test('rejects invalid ids', () => {
    for (const id of ['My-Fork', 'my_fork', 'my--fork', '-my-fork', 'my-fork-']) {
        const errors = errorsOf({ projects: [project({ id })] });
        assert.ok(errors.length > 0, id);
    }
});

test('accepts a lowercase hyphenated id', () => {
    const errors = errorsOf({ projects: [project({ id: 'my-fork-2' })] });
    assert.deepEqual(errors, []);
});

test('rejects empty required strings', () => {
    const errors = errorsOf({
        projects: [project({ branch: '', maintainer: '' })],
    });
    assert.match(errorText(errors), /branch: must not be empty/);
    assert.match(errorText(errors), /maintainer: must not be empty/);
});

test('rejects existing lastUpdated changes on pull requests', () => {
    const base = registry(project({ lastUpdated: '2026-01-01' }));
    const errors = errorsOf(
        { projects: [project({ lastUpdated: '2026-02-01' })] },
        base,
    );
    assert.match(errorText(errors), /lastUpdated: must not be changed/);
});

test('allows a content change while keeping the old lastUpdated', () => {
    const base = registry(project({ branch: 'v2', lastUpdated: '2026-01-01' }));
    const errors = errorsOf(
        { projects: [project({ branch: 'v2-test', lastUpdated: '2026-01-01' })] },
        base,
    );
    assert.deepEqual(errors, []);
});

test('allows a new entry with a placeholder date', () => {
    const base = registry(project({ id: 'existing', lastUpdated: '2026-01-01' }));
    const errors = errorsOf(
        {
            projects: [
                project({ id: 'existing', lastUpdated: '2026-01-01' }),
                project({ id: 'new-entry', lastUpdated: '2026-12-06' }),
            ],
        },
        base,
    );
    assert.deepEqual(errors, []);
});

test('allows changed dates after normalization', () => {
    const base = registry(project({ branch: 'v2', lastUpdated: '2026-01-01' }));
    const result = validateRegistry(
        { projects: [project({ branch: 'v2-test', lastUpdated: '2026-12-06' })] },
        { base, allowUpdatedDates: true },
    );
    assert.deepEqual(result.errors, []);
});

test('rejects date-only changes even after normalization', () => {
    const base = registry(project({ lastUpdated: '2026-01-01' }));
    const result = validateRegistry(
        { projects: [project({ lastUpdated: '2026-12-06' })] },
        { base, allowUpdatedDates: true },
    );
    assert.match(errorText(result.errors), /lastUpdated: must not be changed/);
});

test('sets today for new and changed projects and keeps unchanged dates', () => {
    const base = registry(
        project({ id: 'changed', branch: 'v2', lastUpdated: '2026-01-01' }),
        project({ id: 'unchanged', lastUpdated: '2026-01-02' }),
    );
    const head = registry(
        project({ id: 'changed', branch: 'v2-test', lastUpdated: '2026-01-01' }),
        project({ id: 'unchanged', lastUpdated: '2026-01-02' }),
        project({ id: 'new-entry', lastUpdated: '2026-11-01' }),
    );

    const result = applyLastUpdated(head, base, '2026-12-06');

    assert.equal(
        result.registry.projects.find((entry) => entry.id === 'changed')?.lastUpdated,
        '2026-12-06',
    );
    assert.equal(
        result.registry.projects.find((entry) => entry.id === 'unchanged')?.lastUpdated,
        '2026-01-02',
    );
    assert.equal(
        result.registry.projects.find((entry) => entry.id === 'new-entry')?.lastUpdated,
        '2026-12-06',
    );
    assert.deepEqual(result.changedIds, ['changed', 'new-entry']);
    assert.equal(result.changed, true);
});

test('does not mark an unchanged registry as changed', () => {
    const current = registry(
        project({ id: 'a', lastUpdated: '2026-01-01' }),
        project({ id: 'b', lastUpdated: '2026-01-02' }),
    );
    const result = applyLastUpdated(current, current, '2026-12-06');
    assert.equal(result.changed, false);
    assert.deepEqual(result.changedIds, []);
});

test('reverts a date-only change back to the base date', () => {
    const base = registry(project({ lastUpdated: '2026-01-01' }));
    const head = registry(project({ lastUpdated: '2026-02-01' }));
    const result = applyLastUpdated(head, base, '2026-12-06');
    assert.equal(result.registry.projects[0]?.lastUpdated, '2026-01-01');
    assert.equal(result.changed, true);
});

test('does not touch other projects when one project is removed', () => {
    const base = registry(
        project({ id: 'a', lastUpdated: '2026-01-01' }),
        project({ id: 'b', lastUpdated: '2026-01-02' }),
    );
    const head = registry(project({ id: 'a', lastUpdated: '2026-01-01' }));
    const result = applyLastUpdated(head, base, '2026-12-06');
    assert.equal(result.registry.projects.length, 1);
    assert.equal(result.registry.projects[0]?.lastUpdated, '2026-01-01');
    assert.equal(result.changed, false);
});

test('ignores property order when comparing project content', () => {
    const original = project({ id: 'a', lastUpdated: '2026-01-01' });
    const reordered: RegistryProject = {
        lastUpdated: original.lastUpdated,
        features: original.features,
        releases: original.releases,
        repository: original.repository,
        maintainer: original.maintainer,
        branch: original.branch,
        id: original.id,
    };
    const result = applyLastUpdated(registry(reordered), registry(original), '2026-12-06');
    assert.equal(result.changed, false);
});

test('serializes with two-space indentation and a trailing newline', () => {
    const text = serializeRegistry(registry(project()));
    assert.ok(text.endsWith('\n'));
    assert.match(text, /^\{\n {2}"projects": \[\n {4}\{/);
});

test('reports invalid JSON', () => {
    assert.throws(() => parseRegistryJson('{'), RegistryValidationError);
});
