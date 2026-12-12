import { useState } from 'preact/hooks';
import type { SpecialistPurchase, SpecialistState } from '../../../domains/specialists/model.js';
import {
    currentExpansion,
    isRenewalDue,
    isSameLevelOffer,
    offerIsDisabled,
    renewalPhase,
    renewalPrice,
} from '../../../domains/specialists/renewal.js';
import { formatRemaining } from '../../format.js';
import { formatDateTime } from '../../../kernel/time-format.js';
import { ToggleSwitch } from '../../components/ToggleSwitch.js';
import { useT, type TranslateSource } from '../../i18n-context.js';
import type { StashRenewState } from '../../app/hooks/useStashRenew.js';

export interface StashExpansionPanelProps {
    readonly specialists: SpecialistState | null;
    readonly specialistError: string | null;
    readonly busy: boolean;
    readonly now: number;
    readonly autoRenew: StashRenewState;
    readonly helperMode: boolean;
    readonly compact?: boolean;
    readonly onPurchase: (purchase: SpecialistPurchase) => void | Promise<void>;
    readonly onRefresh: () => void | Promise<void>;
}

function statusLabel(status: string, tr: TranslateSource): string {
    switch (status.trim().toUpperCase()) {
        case 'ACTIVE': return tr('Active');
        case 'IN_GRACE': return tr('In grace');
        case 'AVAILABLE': return tr('Available');
        case 'LOCKED': return tr('Locked');
        case 'EXPIRED': return tr('Expired');
        case 'OWNED': return tr('Owned');
        default: return status;
    }
}

function priceLabel(credits: number | null, tr: TranslateSource): string {
    return credits !== null ? `${credits.toLocaleString()} CR` : tr('Price unavailable');
}

function lastRenewLabel(
    last: { readonly at: number; readonly status: string; readonly message: string },
    tr: TranslateSource,
): string | null {
    switch (last.status) {
        case 'renewed': return tr('Renewed at {time}.', { time: formatDateTime(last.at) });
        case 'expired': return tr('The renewal window has ended.');
        case 'failed': return tr('Last renewal attempt failed at {time}.', { time: formatDateTime(last.at) });
        default: return null;
    }
}

export function StashExpansionPanel({
    specialists,
    specialistError,
    busy,
    now,
    autoRenew,
    helperMode,
    compact = false,
    onPurchase,
    onRefresh,
}: StashExpansionPanelProps) {
    const tr = useT();
    const [confirmKey, setConfirmKey] = useState<string | null>(null);
    const current = currentExpansion(specialists?.expansions ?? [], now);
    const visibleOffers = current
        ? specialists?.offers.filter((offer) => offer.level >= current.level) ?? []
        : specialists?.offers ?? [];
    const phase = renewalPhase(current, now);
    const price = current ? renewalPrice(current, specialists?.offers ?? []) : null;
    const autoStatus = autoRenew.status;
    const notice = autoStatus?.notice ?? null;
    const toggleBusy = autoRenew.busy || busy;
    const canToggleRenew = specialists !== null && !helperMode && !toggleBusy;

    const requestPurchase = async (purchase: SpecialistPurchase, key: string): Promise<void> => {
        if (confirmKey !== key) {
            setConfirmKey(key);
            return;
        }
        setConfirmKey(null);
        await onPurchase(purchase);
    };

    return (
        <div class="v2-expansion-panel">
            {specialistError ? (
                <div class="v2-specialist-error">
                    <p class="v2-text-warn">
                        {tr('Warehouse expansion data could not be loaded: {error}', { error: specialistError })}
                    </p>
                    <button type="button" class="v2-link-button" disabled={busy} onClick={() => void onRefresh()}>
                        {tr('Retry')}
                    </button>
                </div>
            ) : null}

            {notice ? (
                <div class={`v2-expansion-notice${notice.kind === 'grace-ended' ? ' is-important' : ''}`} role="status">
                    <span>
                        {notice.kind === 'grace-ended'
                            ? tr('Warehouse expansion renewal window ended. Buy the desired level below.')
                            : tr('Auto renewal failed: {reason}. Retrying at {time}.', {
                                reason: notice.reason,
                                time: autoStatus?.nextActionAt ? formatDateTime(autoStatus.nextActionAt) : tr('later'),
                            })}
                    </span>
                    <button
                        type="button"
                        class="v2-banner-close"
                        title={tr('Dismiss')}
                        aria-label={tr('Dismiss')}
                        onClick={() => void autoRenew.dismissNotice()}
                    >
                        ×
                    </button>
                </div>
            ) : null}

            {current ? (
                <div class={`v2-expansion-card is-active${isRenewalDue(current, now) ? ' is-renewal-due' : ''}`}>
                    <div class="v2-expansion-main">
                        <strong>{tr('Level {level}', { level: current.level })}</strong>
                        <span class="v2-expansion-meta">
                            {tr('+{slots} warehouse slots', { slots: current.bonusSlots })}
                            {' · '}
                            {current.expiresAt
                                ? tr('Remaining: {time}', { time: formatRemaining(current.expiresAt, now) })
                                : tr('No expiry reported')}
                            {current.gracePeriodEndAt
                                ? ` · ${tr('Grace ends in {time}', { time: formatRemaining(current.gracePeriodEndAt, now) })}`
                                : ''}
                        </span>
                    </div>
                    <span class={`v2-tag ${phase === 'grace' ? 'v2-tag-warn' : 'v2-tag-ok'} v2-expansion-status`}>
                        {statusLabel(current.status, tr)}
                    </span>
                    {phase === 'grace' ? (
                        <div class="v2-expansion-notice is-important" role="status">
                            <span>
                                {tr('Renewal window open — renew before {time}.', {
                                    time: current.gracePeriodEndAt ? formatDateTime(current.gracePeriodEndAt) : tr('the grace period ends'),
                                })}
                            </span>
                        </div>
                    ) : null}
                    {phase === 'active' ? (
                        <p class="v2-muted">
                            {tr('Renewal opens when the current term ends: {time}.', {
                                time: current.expiresAt ? formatDateTime(current.expiresAt) : tr('unknown'),
                            })}
                        </p>
                    ) : null}
                    {phase === 'grace' && price ? (
                        <button
                            type="button"
                            class={`v2-expansion-action${confirmKey === `renew:${current.level}:${price.priceId}` ? ' is-confirming' : ''}`}
                            disabled={busy}
                            onClick={() => void requestPurchase({
                                specialistType: current.specialistType,
                                kind: current.kind,
                                level: current.level,
                                priceId: price.priceId,
                            }, `renew:${current.level}:${price.priceId}`)}
                        >
                            {confirmKey === `renew:${current.level}:${price.priceId}`
                                ? tr('Confirm renew · {price}', { price: priceLabel(price.credits, tr) })
                                : tr('Renew · {price}', { price: priceLabel(price.credits, tr) })}
                        </button>
                    ) : phase === 'grace' ? (
                        <p class="v2-text-warn">{tr('Renewal price is unavailable.')}</p>
                    ) : null}
                </div>
            ) : null}

            {!specialistError && specialists && !specialists.available && !current ? (
                <p class="v2-muted">{tr('Warehouse expansion service is not available.')}</p>
            ) : null}
            {!specialistError && specialists === null ? (
                <p class="v2-muted">{tr('Warehouse expansion data is not loaded.')}</p>
            ) : null}

            {!compact ? <div class="v2-expansion-divider" aria-hidden="true" /> : null}
            <div class={`v2-expansion-auto-renew${compact ? '' : ' is-plain'}`}>
                <div>
                    <strong>{tr('Auto renew warehouse expansion')}</strong>
                    <p class="v2-muted">{tr('Renews the current level during its grace period.')}</p>
                    {autoStatus?.enabled ? (
                        <p class="v2-muted">
                            {autoStatus.nextActionAt
                                ? tr('Next check: {time}', { time: formatDateTime(autoStatus.nextActionAt) })
                                : tr('Waiting for an active expansion.')}
                        </p>
                    ) : null}
                    {autoStatus?.last && lastRenewLabel(autoStatus.last, tr) ? (
                        <p class="v2-muted">{lastRenewLabel(autoStatus.last, tr)}</p>
                    ) : null}
                    {autoRenew.error ? <p class="v2-text-warn">{autoRenew.error}</p> : null}
                </div>
                <ToggleSwitch
                    checked={autoStatus?.enabled ?? false}
                    disabled={!canToggleRenew}
                    label={tr('Auto renew warehouse expansion')}
                    onChange={() => { void autoRenew.toggle(); }}
                />
            </div>

            {!compact && specialists?.available ? (
                <>
                    {specialists.expansions.length === 0 && specialists.offers.length === 0 ? (
                        <p class="v2-muted">{tr('No warehouse expansion offers are available.')}</p>
                    ) : null}
                    {visibleOffers.map((offer) => {
                        const key = `${offer.kind}:${offer.level}:${offer.priceId}`;
                        const sameLevel = isSameLevelOffer(offer.level, current, now);
                        const disabled = offerIsDisabled(offer.level, current, now);
                        const confirming = confirmKey === key;
                        return (
                            <div class="v2-expansion-card" key={`offer-${offer.specialistId}-${offer.kind}-${offer.level}`}>
                                <div class="v2-expansion-main">
                                    <strong>{tr('Level {level}', { level: offer.level })}</strong>
                                    <span class="v2-expansion-meta">{tr('+{slots} warehouse slots', { slots: offer.bonusSlots })}</span>
                                </div>
                                <span class="v2-tag v2-expansion-status">{statusLabel(offer.status, tr)}</span>
                                <button
                                    type="button"
                                    class={`v2-expansion-action${confirming ? ' is-confirming' : ''}`}
                                    disabled={busy || disabled}
                                    title={disabled
                                        ? sameLevel
                                            ? tr('Renew the current level from the card above.')
                                            : tr('Cannot buy a lower level while a higher expansion is active.')
                                        : undefined}
                                    onClick={() => {
                                        if (disabled) return;
                                        void requestPurchase({
                                            specialistType: offer.specialistType,
                                            kind: offer.kind,
                                            level: offer.level,
                                            priceId: offer.priceId,
                                        }, key);
                                    }}
                                >
                                    {disabled
                                        ? sameLevel ? tr('Renew above') : tr('Cannot downgrade')
                                        : confirming
                                            ? tr('Confirm purchase · {price}', { price: priceLabel(offer.credits, tr) })
                                            : tr('Purchase · {price}', { price: priceLabel(offer.credits, tr) })}
                                </button>
                            </div>
                        );
                    })}
                </>
            ) : null}
        </div>
    );
}
