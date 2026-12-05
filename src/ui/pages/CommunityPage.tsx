import type { CommunityProject } from '../../contracts/community-registry.js';
import { formatDateTime } from '../../kernel/time-format.js';
import { PanelCard } from '../components/PanelCard.js';
import { RefreshButton } from '../components/RefreshButton.js';
import { translate, type UiLanguage } from '../i18n.js';
import { filterCommunityProjects, isSafeGitHubUrl } from '../app/view-models/community.js';

export interface CommunityPageProps {
    readonly language: UiLanguage;
    readonly projects: readonly CommunityProject[];
    readonly loaded: boolean;
    readonly loading: boolean;
    readonly refreshing: boolean;
    readonly stale: boolean;
    readonly error: boolean;
    readonly fetchedAt: number | null;
    readonly query: string;
    readonly onQueryChange: (value: string) => void;
    readonly onRefresh: () => void | Promise<void>;
}

export interface CommunityProjectCardProps {
    readonly project: CommunityProject;
    readonly language: UiLanguage;
}

export function CommunityProjectCard({ project, language }: CommunityProjectCardProps) {
    const tr = (source: string, vars?: Readonly<Record<string, string | number>>) => translate(language, source, vars);
    const repository = isSafeGitHubUrl(project.repository) ? project.repository : null;
    const releases = isSafeGitHubUrl(project.releases) ? project.releases : null;

    return (
        <PanelCard
            title={project.branch}
            titleAccessory={<span class="v2-tag">{tr('Branch')}</span>}
            description={tr('Maintained by {name}', { name: project.maintainer })}
            collapsible={false}
            className="v2-community-card"
        >
            <p class="v2-community-features-title">{tr('Features')}</p>
            <ul class="v2-community-features">
                {project.features.map((feature, index) => (
                    <li key={`${project.id}-feature-${index}`}>{feature}</li>
                ))}
            </ul>
            {repository !== null || releases !== null ? (
                <div class="v2-community-links">
                    {repository !== null ? (
                        <a href={repository} target="_blank" rel="noreferrer noopener">
                            {tr('Repository')} ↗
                        </a>
                    ) : null}
                    {releases !== null ? (
                        <a href={releases} target="_blank" rel="noreferrer noopener">
                            {tr('Releases')} ↗
                        </a>
                    ) : null}
                </div>
            ) : null}
            <p class="v2-community-updated">
                {tr('Last Updated')}: {project.lastUpdated}
            </p>
        </PanelCard>
    );
}

export function CommunityPage({
    language,
    projects,
    loaded,
    loading,
    refreshing,
    stale,
    error,
    fetchedAt,
    query,
    onQueryChange,
    onRefresh,
}: CommunityPageProps) {
    const tr = (source: string, vars?: Readonly<Record<string, string | number>>) => translate(language, source, vars);
    const filtered = filterCommunityProjects(projects, query);
    const showError = error && projects.length === 0;
    const showLoading = !showError && (!loaded || loading) && projects.length === 0;
    const showEmpty = loaded && !showError && !showLoading && projects.length === 0;
    const showNoMatches = loaded && !showError && !showLoading && projects.length > 0 && filtered.length === 0;
    const showStale = stale;
    const disableRefresh = loading || refreshing || (!loaded && !error);

    return (
        <div class="v2-community-page">
            <section class="v2-card v2-community-intro">
                <h2>{tr('Community')}</h2>
                <p class="v2-muted">
                    {tr('Discover community-maintained COR3 Helper forks and their unique features.')}
                </p>
                <p class="v2-community-disclaimer">
                    {tr(
                        'Community projects are independently maintained and are not officially endorsed by the upstream project.',
                    )}
                </p>
                <div class="v2-community-toolbar">
                    <label class="v2-community-search">
                        <span class="v2-sr-only">{tr('Search')}</span>
                        <input
                            type="search"
                            value={query}
                            placeholder={tr('Search projects...')}
                            onInput={(event) => onQueryChange((event.currentTarget as HTMLInputElement).value)}
                        />
                    </label>
                    <RefreshButton
                        label={refreshing ? tr('Refreshing...') : tr('Refresh')}
                        disabled={disableRefresh}
                        onClick={onRefresh}
                    />
                </div>
            </section>

            {showLoading ? <p class="v2-community-state">{tr('Loading community projects...')}</p> : null}
            {showError ? (
                <p class="v2-community-state v2-text-error">{tr('Failed to load community projects.')}</p>
            ) : null}
            {showStale ? (
                <p class="v2-community-state v2-text-warn">
                    {tr('Showing cached data')}
                    {fetchedAt !== null ? ` · ${tr('Last fetched: {time}', { time: formatDateTime(fetchedAt) })}` : ''}
                </p>
            ) : null}
            {showEmpty ? <p class="v2-community-state">{tr('No community projects found')}</p> : null}
            {showNoMatches ? <p class="v2-community-state">{tr('No projects match your search.')}</p> : null}

            {filtered.map((project) => (
                <CommunityProjectCard key={project.id} project={project} language={language} />
            ))}

            <PanelCard title={tr('Community disclaimer')} collapsible={false} className="v2-community-footer">
                <ul>
                    <li>{tr('Community projects are independently maintained.')}</li>
                    <li>{tr('Listing does not imply official endorsement.')}</li>
                    <li>{tr('Review third-party repositories and releases before installing.')}</li>
                    <li>{tr('The extension does not guarantee the security or quality of community forks.')}</li>
                </ul>
            </PanelCard>
        </div>
    );
}
