import type { ComponentChildren } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { BrandHeader } from '../components/BrandHeader.js';
import { t, type UiLanguage } from '../i18n.js';

export type PopupPage = 'overview' | 'progress' | 'automation' | 'game' | 'branch' | 'settings' | 'developer' | 'faq';

export interface NavArrowState {
    readonly left: boolean;
    readonly right: boolean;
}

export function navArrowState(scrollLeft: number, clientWidth: number, scrollWidth: number): NavArrowState {
    const max = Math.max(0, scrollWidth - clientWidth);
    return {
        left: max > 1 && scrollLeft > 1,
        right: max > 1 && scrollLeft < max - 1,
    };
}

/** Navigation order shared by the shell and the order regression test. */
export function buildNavigationPages(
    language: UiLanguage,
    helperMode: boolean,
    developerMode: boolean,
): readonly (readonly [PopupPage, string])[] {
    return [
        ['overview', t(language, 'nav.overview')],
        ['progress', t(language, 'nav.progress')],
        ...(helperMode ? [] : [['automation', t(language, 'nav.automation')] as const]),
        ['game', t(language, 'nav.game')],
        ['settings', t(language, 'nav.settings')],
        ['faq', t(language, 'nav.faq')],
        ...(developerMode ? [['developer', t(language, 'nav.developer')] as const] : []),
        ['branch', t(language, 'nav.branch')],
    ];
}

export interface AppShellProps {
    readonly language: UiLanguage;
    readonly authenticated: boolean;
    readonly helperMode: boolean;
    readonly activePage: PopupPage;
    readonly developerMode: boolean;
    readonly windowMode?: boolean;
    readonly onOpenWindow?: (() => void) | undefined;
    readonly onRefreshAuth?: (() => void | Promise<void>) | undefined;
    readonly onPageChange: (page: PopupPage) => void;
    readonly children: ComponentChildren;
}

export function AppShell({
    language,
    authenticated,
    helperMode,
    activePage,
    developerMode,
    windowMode = false,
    onOpenWindow,
    onRefreshAuth,
    onPageChange,
    children,
}: AppShellProps) {
    const pages = buildNavigationPages(language, helperMode, developerMode);
    const navScrollRef = useRef<HTMLDivElement>(null);
    const [navArrows, setNavArrows] = useState<NavArrowState>({ left: false, right: false });

    const updateNavArrows = useCallback(() => {
        const element = navScrollRef.current;
        if (!element) return;
        const next = navArrowState(element.scrollLeft, element.clientWidth, element.scrollWidth);
        setNavArrows((current) => (current.left === next.left && current.right === next.right ? current : next));
    }, []);

    useEffect(() => {
        const element = navScrollRef.current;
        if (!element) return;
        updateNavArrows();
        element.addEventListener('scroll', updateNavArrows, { passive: true });
        window.addEventListener('resize', updateNavArrows);
        const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateNavArrows) : null;
        observer?.observe(element);
        return () => {
            element.removeEventListener('scroll', updateNavArrows);
            window.removeEventListener('resize', updateNavArrows);
            observer?.disconnect();
        };
    }, [updateNavArrows]);

    useEffect(() => {
        const frame = requestAnimationFrame(() => {
            navScrollRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            updateNavArrows();
        });
        return () => cancelAnimationFrame(frame);
    }, [activePage, language, helperMode, developerMode, updateNavArrows]);

    const scrollNav = (direction: -1 | 1) => {
        const element = navScrollRef.current;
        if (!element) return;
        element.scrollBy({
            left: direction * Math.max(80, Math.round(element.clientWidth * 0.8)),
            behavior: 'smooth',
        });
    };

    const handleNavWheel = (event: WheelEvent) => {
        const element = navScrollRef.current;
        if (!element) return;
        if (element.scrollWidth - element.clientWidth <= 1) return;
        if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
        event.preventDefault();
        element.scrollLeft += event.deltaY;
    };

    return (
        <main class={`v2-shell${windowMode ? ' v2-window-shell' : ''}`}>
            <BrandHeader>
                {!authenticated ? (
                    <button
                        type="button"
                        class="v2-status v2-status-bad v2-status-action"
                        title={t(language, 'status.authHint')}
                        onClick={() => void onRefreshAuth?.()}
                    >
                        {t(language, 'status.needsRefresh')}
                    </button>
                ) : null}
                {onOpenWindow ? (
                    <button
                        type="button"
                        class="v2-header-action"
                        title={t(language, 'header.openWindow')}
                        aria-label={t(language, 'header.openWindow')}
                        onClick={onOpenWindow}
                    >
                        ⧉
                    </button>
                ) : null}
            </BrandHeader>

            <nav class="v2-top-nav">
                <button
                    type="button"
                    class={`v2-nav-arrow${navArrows.left ? '' : ' is-hidden'}`}
                    aria-label={t(language, 'nav.scrollLeft')}
                    title={t(language, 'nav.scrollLeft')}
                    aria-hidden={!navArrows.left}
                    tabIndex={navArrows.left ? 0 : -1}
                    onClick={() => scrollNav(-1)}
                >
                    ‹
                </button>
                <div class="v2-top-nav-scroll" ref={navScrollRef} onWheel={handleNavWheel}>
                    {pages.map(([page, label]) => (
                        <button
                            key={page}
                            type="button"
                            class={activePage === page ? 'active' : ''}
                            aria-current={activePage === page ? 'page' : undefined}
                            onClick={() => onPageChange(page)}
                        >
                            {label}
                        </button>
                    ))}
                </div>
                <button
                    type="button"
                    class={`v2-nav-arrow${navArrows.right ? '' : ' is-hidden'}`}
                    aria-label={t(language, 'nav.scrollRight')}
                    title={t(language, 'nav.scrollRight')}
                    aria-hidden={!navArrows.right}
                    tabIndex={navArrows.right ? 0 : -1}
                    onClick={() => scrollNav(1)}
                >
                    ›
                </button>
            </nav>

            {children}
        </main>
    );
}
