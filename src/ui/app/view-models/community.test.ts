import { describe, expect, it } from 'vitest';
import type { CommunityProject } from '../../../contracts/community-registry.js';
import { filterCommunityProjects, isSafeGitHubUrl } from './community.js';

const alpha: CommunityProject = {
    id: 'alpha',
    branch: 'v2-alpha',
    maintainer: 'alice',
    repository: 'https://github.com/alice/alpha',
    releases: 'https://github.com/alice/alpha/releases',
    features: ['Alpha automation.', 'Alpha diagnostics.'],
    lastUpdated: '2026-12-06',
};

const beta: CommunityProject = {
    id: 'beta',
    branch: 'v3-beta',
    maintainer: 'bob',
    repository: 'https://github.com/bob/beta',
    releases: 'https://github.com/bob/beta/releases',
    features: ['Beta UI.', 'Beta tools.'],
    lastUpdated: '2026-11-01',
};

describe('filterCommunityProjects', () => {
    it('returns every project for an empty query', () => {
        const result = filterCommunityProjects([alpha, beta], '   ');
        expect(result.map((project) => project.id)).toEqual(['alpha', 'beta']);
    });

    it('searches branch, maintainer and features without case sensitivity', () => {
        expect(filterCommunityProjects([alpha, beta], 'V2-ALPHA').map((project) => project.id)).toEqual(['alpha']);
        expect(filterCommunityProjects([alpha, beta], 'BOB').map((project) => project.id)).toEqual(['beta']);
        expect(filterCommunityProjects([alpha, beta], 'beta tools').map((project) => project.id)).toEqual(['beta']);
    });

    it('returns an empty list when nothing matches', () => {
        expect(filterCommunityProjects([alpha, beta], 'no-such-project')).toEqual([]);
    });

    it('searches every feature entry, including a fifth feature', () => {
        const manyFeatures: CommunityProject = {
            ...alpha,
            features: ['One.', 'Two.', 'Three.', 'Four.', 'Five.'],
        };
        expect(filterCommunityProjects([manyFeatures], 'five')).toEqual([manyFeatures]);
    });

    it('does not mutate the original list', () => {
        const source = [alpha, beta];
        filterCommunityProjects(source, 'alpha');
        expect(source).toEqual([alpha, beta]);
    });
});

describe('isSafeGitHubUrl', () => {
    it('accepts HTTPS GitHub pages', () => {
        expect(isSafeGitHubUrl('https://github.com/alice/alpha')).toBe(true);
        expect(isSafeGitHubUrl('https://github.com/alice/alpha/releases')).toBe(true);
    });

    it('rejects dangerous protocols and non-GitHub hosts', () => {
        expect(isSafeGitHubUrl('http://github.com/alice/alpha')).toBe(false);
        expect(isSafeGitHubUrl('javascript:alert(1)')).toBe(false);
        expect(isSafeGitHubUrl('data:text/html,hi')).toBe(false);
        expect(isSafeGitHubUrl('https://gitlab.com/alice/alpha')).toBe(false);
        expect(isSafeGitHubUrl('https://github.com.evil.test/alice/alpha')).toBe(false);
        expect(isSafeGitHubUrl('not a url')).toBe(false);
    });
});
