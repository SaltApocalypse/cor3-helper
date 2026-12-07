import type { BranchProject } from '../../contracts/branch-registry.js';
import { formatDateTime } from '../../kernel/time-format.js';
import { PanelCard } from '../components/PanelCard.js';
import { RefreshButton } from '../components/RefreshButton.js';
import { translate, type UiLanguage } from '../i18n.js';
import { filterBranchProjects, isSafeGitHubUrl } from '../app/view-models/branch.js';

export interface BranchPageProps {
    readonly language: UiLanguage;
    readonly projects: readonly BranchProject[];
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

export interface BranchProjectCardProps {
    readonly project: BranchProject;
    readonly language: UiLanguage;
}

export function BranchProjectCard({ project, language }: BranchProjectCardProps) {
    const tr = (source: string, vars?: Readonly<Record<string, string | number>>) => translate(language, source, vars);
    const repository = isSafeGitHubUrl(project.repository) ? project.repository : null;
    const releases = isSafeGitHubUrl(project.releases) ? project.releases : null;

    return (
        <PanelCard
            title={project.branch}
            titleAccessory={<span class="v2-tag">{tr('Branch')}</span>}
            description={tr('Maintained by {name}', { name: project.maintainer })}
            collapsible={false}
            className="v2-branch-card"
        >
            <p class="v2-branch-features-title">{tr('Features')}</p>
            <ul class="v2-branch-features">
                {project.features.map((feature, index) => (
                    <li key={`${project.id}-feature-${index}`}>{feature}</li>
                ))}
            </ul>
            {repository !== null || releases !== null ? (
                <div class="v2-branch-links">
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
            <p class="v2-branch-updated">
                {tr('Last Updated')}: {project.lastUpdated}
            </p>
        </PanelCard>
    );
}

export function BranchPage({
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
}: BranchPageProps) {
    const tr = (source: string, vars?: Readonly<Record<string, string | number>>) => translate(language, source, vars);
    const filtered = filterBranchProjects(projects, query);
    const showError = error && projects.length === 0;
    const showLoading = !showError && (!loaded || loading) && projects.length === 0;
    const showEmpty = loaded && !showError && !showLoading && projects.length === 0;
    const showNoMatches = loaded && !showError && !showLoading && projects.length > 0 && filtered.length === 0;
    const showStale = stale;
    const disableRefresh = loading || refreshing || (!loaded && !error);

    return (
        <div class="v2-branch-page">
            <section class="v2-card v2-branch-intro">
                <h2>{tr('Branch')}</h2>
                <p class="v2-muted">{tr('Discover COR3 Helper branches and their unique features.')}</p>
                <p class="v2-branch-disclaimer">
                    {tr(
                        'Listed branches are independently maintained and are not officially endorsed by the upstream project.',
                    )}
                </p>
                <div class="v2-branch-toolbar">
                    <label class="v2-branch-search">
                        <span class="v2-sr-only">{tr('Search')}</span>
                        <input
                            type="search"
                            value={query}
                            placeholder={tr('Search branches...')}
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

            {showLoading ? <p class="v2-branch-state">{tr('Loading branches...')}</p> : null}
            {showError ? <p class="v2-branch-state v2-text-error">{tr('Failed to load branches.')}</p> : null}
            {showStale ? (
                <p class="v2-branch-state v2-text-warn">
                    {tr('Showing cached data')}
                    {fetchedAt !== null ? ` · ${tr('Last fetched: {time}', { time: formatDateTime(fetchedAt) })}` : ''}
                </p>
            ) : null}
            {showEmpty ? <p class="v2-branch-state">{tr('No branches found')}</p> : null}
            {showNoMatches ? <p class="v2-branch-state">{tr('No branches match your search.')}</p> : null}

            {filtered.map((project) => (
                <BranchProjectCard key={project.id} project={project} language={language} />
            ))}

            <PanelCard title={tr('Branch disclaimer')} collapsible={false} className="v2-branch-footer">
                <ul>
                    <li>{tr('Listed branches are independently maintained.')}</li>
                    <li>{tr('Listing does not imply official endorsement.')}</li>
                    <li>{tr('Review third-party repositories and releases before installing.')}</li>
                    <li>{tr('The extension does not guarantee the security or quality of listed branches.')}</li>
                </ul>
            </PanelCard>
        </div>
    );
}
