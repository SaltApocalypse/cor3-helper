import { describe, expect, it, vi } from 'vitest';
import type { CommunityProject } from '../../contracts/community-registry.js';
import { RefreshButton } from '../components/RefreshButton.js';
import { CommunityPage, CommunityProjectCard, type CommunityPageProps } from './CommunityPage.js';

interface VNodeLike {
    readonly type?: unknown;
    readonly props?: Record<string, any>;
}

function isVNode(value: unknown): value is VNodeLike {
    return typeof value === 'object' && value !== null && 'type' in value;
}

function collect(node: unknown, predicate: (node: VNodeLike) => boolean, out: VNodeLike[] = []): VNodeLike[] {
    if (Array.isArray(node)) {
        for (const child of node) collect(child, predicate, out);
        return out;
    }
    if (!isVNode(node)) return out;
    if (predicate(node)) out.push(node);
    collect(node.props?.children, predicate, out);
    return out;
}

function textOf(node: unknown): string {
    if (node === null || node === undefined || node === false || node === true) return '';
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(textOf).join(' ');
    if (!isVNode(node)) return '';
    const props = node.props ?? {};
    return [props.title, props.description, props.label, textOf(props.children)]
        .filter((part): part is string => typeof part === 'string' && part.length > 0)
        .join(' ');
}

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

function page(overrides: Partial<CommunityPageProps> = {}) {
    return CommunityPage({
        language: 'en',
        projects: [alpha],
        loaded: true,
        loading: false,
        refreshing: false,
        stale: false,
        error: false,
        fetchedAt: null,
        query: '',
        onQueryChange: () => {},
        onRefresh: () => {},
        ...overrides,
    });
}

const cardIds = (node: unknown): string[] =>
    collect(node, (entry) => entry.type === CommunityProjectCard).map((entry) => {
        const project = entry.props?.project as CommunityProject | undefined;
        if (!project) throw new Error('Community card is missing its project prop');
        return project.id;
    });

describe('CommunityPage', () => {
    it('renders the intro, disclaimer, and one card per project', () => {
        const node = page({ projects: [alpha, beta] });
        const text = textOf(node);

        expect(text).toContain('Discover community-maintained COR3 Helper forks and their unique features.');
        expect(text).toContain(
            'Community projects are independently maintained and are not officially endorsed by the upstream project.',
        );
        expect(text).toContain('Community disclaimer');
        expect(text).toContain('Listing does not imply official endorsement.');
        expect(text).toContain('Review third-party repositories and releases before installing.');
        expect(text).toContain('The extension does not guarantee the security or quality of community forks.');
        expect(cardIds(node)).toEqual(['alpha', 'beta']);
    });

    it('renders both features, the maintainer, the date and safe external links', () => {
        const node = CommunityProjectCard({ project: alpha, language: 'en' });
        const text = textOf(node);

        expect(text).toContain('v2-alpha');
        expect(text).toContain('Maintained by alice');
        expect(text).toContain('Alpha automation.');
        expect(text).toContain('Alpha diagnostics.');
        expect(text).toContain('Last Updated');
        expect(text).toContain('2026-12-06');

        const links = collect(node, (entry) => entry.type === 'a');
        expect(links).toHaveLength(2);
        expect(links[0]?.props).toMatchObject({ href: alpha.repository, target: '_blank' });
        expect(links[0]?.props?.rel).toContain('noreferrer');
        expect(links[0]?.props?.rel).toContain('noopener');
        expect(links[1]?.props).toMatchObject({ href: alpha.releases, target: '_blank' });
    });

    it('renders one, three and five features dynamically', () => {
        for (const count of [1, 3, 5]) {
            const features = Array.from({ length: count }, (_, index) => `Feature ${index + 1}.`);
            const node = CommunityProjectCard({
                project: { ...alpha, features },
                language: 'en',
            });
            const text = textOf(node);
            for (const feature of features) expect(text).toContain(feature);
            expect(collect(node, (entry) => entry.type === 'li')).toHaveLength(count);
        }
    });

    it('hides unsafe links', () => {
        const unsafe = {
            ...alpha,
            repository: 'javascript:alert(1)',
            releases: 'data:text/html,hello',
        } as CommunityProject;
        const node = CommunityProjectCard({ project: unsafe, language: 'en' });
        expect(collect(node, (entry) => entry.type === 'a')).toHaveLength(0);
    });

    it('filters by branch, maintainer, feature and restores the full list', () => {
        const projects = [alpha, beta];

        expect(cardIds(page({ projects, query: 'v2-alpha' }))).toEqual(['alpha']);
        expect(cardIds(page({ projects, query: 'BOB' }))).toEqual(['beta']);
        expect(cardIds(page({ projects, query: 'beta tools' }))).toEqual(['beta']);
        expect(cardIds(page({ projects, query: '' }))).toEqual(['alpha', 'beta']);
        expect(cardIds(page({ projects, query: 'no-such-project' }))).toEqual([]);
        expect(textOf(page({ projects, query: 'no-such-project' }))).toContain('No projects match your search.');
    });

    it('shows loading before the first response', () => {
        expect(textOf(page({ loaded: false, loading: true, projects: [] }))).toContain('Loading community projects...');
        expect(textOf(page({ loaded: false, loading: false, projects: [] }))).toContain(
            'Loading community projects...',
        );
    });

    it('shows an error when the first load fails', () => {
        expect(textOf(page({ loaded: true, error: true, projects: [] }))).toContain(
            'Failed to load community projects.',
        );
    });

    it('shows the empty state for a valid empty registry', () => {
        expect(textOf(page({ loaded: true, projects: [] }))).toContain('No community projects found');
    });

    it('shows the cached-data hint without clearing the list', () => {
        const node = page({
            projects: [alpha],
            stale: true,
            fetchedAt: 1_700_000_000_000,
        });
        const text = textOf(node);
        expect(text).toContain('Showing cached data');
        expect(text).toContain('Last fetched:');
        expect(cardIds(node)).toEqual(['alpha']);
    });

    it('keeps the list and search empty state when a refresh fails', () => {
        const node = page({
            projects: [alpha],
            error: true,
            stale: true,
            query: 'no-such-project',
        });
        const text = textOf(node);
        expect(text).toContain('Showing cached data');
        expect(text).toContain('No projects match your search.');
        expect(text).not.toContain('Failed to load community projects.');
    });

    it('wires the refresh button and disables it while refreshing', () => {
        const onRefresh = vi.fn();
        const ready = page({ onRefresh });
        const button = collect(ready, (entry) => entry.type === RefreshButton)[0];
        expect(button?.props?.disabled).toBe(false);
        button?.props?.onClick?.();
        expect(onRefresh).toHaveBeenCalledTimes(1);

        const refreshing = page({ refreshing: true });
        const refreshingButton = collect(refreshing, (entry) => entry.type === RefreshButton)[0];
        expect(refreshingButton?.props?.disabled).toBe(true);
        expect(refreshingButton?.props?.label).toBe('Refreshing...');
    });

    it('wires the search input', () => {
        const onQueryChange = vi.fn();
        const node = page({ onQueryChange });
        const input = collect(node, (entry) => entry.type === 'input')[0];
        expect(input?.props?.placeholder).toBe('Search projects...');
        input?.props?.onInput?.({ currentTarget: { value: 'alice' } });
        expect(onQueryChange).toHaveBeenCalledWith('alice');
    });
});
