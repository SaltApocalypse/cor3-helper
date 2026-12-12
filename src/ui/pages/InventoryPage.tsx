import { useState } from 'preact/hooks';
import type {
    AutoMailStatus,
    InventoryItemView,
    InventoryPreviewResult,
    InventorySummary,
} from '../../application/popup/portal.js';
import type { SpecialistPurchase, SpecialistState } from '../../domains/specialists/model.js';
import { ActionButton } from '../components/ActionButton.js';
import { ToggleSwitch } from '../components/ToggleSwitch.js';
import { StashExpansionPanel } from '../features/inventory/StashExpansionPanel.js';
import type { StashRenewState } from '../app/hooks/useStashRenew.js';
import { useT } from '../i18n-context.js';

const SELL_TIERS = [
    { value: 'COMMON', label: 'COMMON' },
    { value: 'RARE', label: 'RARE' },
] as const;
const SELL_TAGS = [
    { value: 'none', label: 'NONE' },
    { value: 'craft', label: 'CRAFT' },
] as const;
const TIER_ORDER: Record<string, number> = { QUEST: 0, LEGENDARY: 1, EPIC: 2, SUPERRARE: 3, RARE: 4, COMMON: 5 };

export type InventorySellTier = (typeof SELL_TIERS)[number]['value'];
export type InventorySellTag = (typeof SELL_TAGS)[number]['value'];

interface InventoryGroup {
    readonly key: string;
    readonly item: InventoryItemView;
    readonly quantity: number;
}

export interface InventoryPageProps {
    readonly inventory: InventorySummary | null;
    readonly inventoryStatus: string;
    readonly busy: boolean;
    readonly onSort: () => boolean | Promise<boolean>;
    readonly items: readonly InventoryItemView[];
    readonly inventoryFilter: string;
    readonly onInventoryFilterChange: (value: string) => void;
    readonly onSellItem: (id: string) => void | Promise<void>;
    readonly sellingItemId: string | null;
    readonly sellTier: InventorySellTier;
    readonly onSellTierChange: (tier: InventorySellTier) => void;
    readonly sellTag: InventorySellTag;
    readonly onSellTagChange: (tag: InventorySellTag) => void;
    readonly sellPreview: InventoryPreviewResult | null;
    readonly onSellFilter: () => boolean | Promise<boolean>;
    readonly autoMail: AutoMailStatus | null;
    readonly autoMailBusy: boolean;
    readonly onToggleAutoMail: () => void | Promise<void>;
    readonly mailClaimBusy: boolean;
    readonly onClaimMailbox: () => boolean | Promise<boolean>;
    readonly specialists: SpecialistState | null;
    readonly specialistError: string | null;
    readonly specialistBusy: boolean;
    readonly autoRenew: StashRenewState;
    readonly now: number;
    readonly onPurchaseSpecialist: (purchase: SpecialistPurchase) => void | Promise<void>;
    readonly onRefreshInventory: () => void | Promise<void>;
    readonly helperMode: boolean;
    readonly panelOpen: Readonly<Record<string, boolean>>;
    readonly onPanelOpenChange: (key: string, open: boolean) => void;
}

function tierClass(tier: string): string {
    return `v2-tier-${tier.toLowerCase()}`;
}

function canSellDirectly(item: InventoryItemView): boolean {
    const tier = item.tier.toUpperCase();
    return item.canSell && item.sellPrice > 0 && (tier === 'COMMON' || tier === 'RARE');
}

function groupItems(items: readonly InventoryItemView[]): InventoryGroup[] {
    const groups = new Map<string, InventoryGroup>();
    for (const item of items) {
        const key = item.itemConfigId ?? `${item.name}|${item.tier}|${item.canCraft ? 'craft' : 'plain'}`;
        const existing = groups.get(key);
        if (existing) {
            groups.set(key, {
                ...existing,
                quantity: existing.quantity + item.quantity,
            });
        } else {
            groups.set(key, {
                key,
                item,
                quantity: item.quantity,
            });
        }
    }
    return [...groups.values()];
}

export function InventoryPage({
    inventory,
    inventoryStatus,
    busy,
    onSort,
    items,
    inventoryFilter,
    onInventoryFilterChange,
    onSellItem,
    sellingItemId,
    sellTier,
    onSellTierChange,
    sellTag,
    onSellTagChange,
    sellPreview,
    onSellFilter,
    autoMail,
    autoMailBusy,
    onToggleAutoMail,
    mailClaimBusy,
    onClaimMailbox,
    specialists,
    specialistError,
    specialistBusy,
    autoRenew,
    now,
    onPurchaseSpecialist,
    onRefreshInventory,
    helperMode,
    panelOpen,
    onPanelOpenChange,
}: InventoryPageProps) {
    const tr = useT();
    const [visibleLimit, setVisibleLimit] = useState(200);

    const autoMailEnabled = autoMail?.enabled ?? false;
    const totalValue = items.reduce((sum, item) => sum + (item.canSell ? item.sellPrice * item.quantity : 0), 0);
    const filteredGroups = groupItems(items)
        .filter(
            (group) =>
                inventoryFilter.length === 0 ||
                `${group.item.name} ${group.item.tier} ${group.item.tags.join(' ')}`
                    .toLowerCase()
                    .includes(inventoryFilter.toLowerCase()),
        )
        .sort((left, right) => {
            const byTier =
                (TIER_ORDER[left.item.tier.toUpperCase()] ?? 6) - (TIER_ORDER[right.item.tier.toUpperCase()] ?? 6);
            if (byTier !== 0) return byTier;
            return left.item.name.localeCompare(right.item.name);
        });
    const visibleGroups = filteredGroups.slice(0, visibleLimit);
    return (
        <div class="v2-stash">
            <section class="v2-stash-overview">
                <div class="v2-stash-overview-head">
                    <strong>{tr('Warehouse overview')}</strong>
                    <ActionButton
                        onAction={onSort}
                        disabled={busy}
                        loadingLabel={tr('Sorting...')}
                        successLabel={tr('Sorted')}
                        errorLabel={tr('Sort failed')}
                    >
                        {tr('Sort warehouse')}
                    </ActionButton>
                </div>
                <p class="v2-stash-overview-line">
                    {inventory
                        ? tr('Warehouse space: {width} × {rows} · {used}/{max} capacity', {
                              width: inventory.gridWidth ?? '?',
                              rows: inventory.usableRows ?? '?',
                              used: inventory.currentUsage ?? inventory.items,
                              max: inventory.maxCapacity ?? '?',
                          })
                        : tr('Warehouse data not loaded')}
                </p>
                {inventory ? (
                    <p class="v2-stash-overview-line">
                        {tr('Total value:')} <span class="v2-stash-total-value">{totalValue.toLocaleString()} cr</span>
                    </p>
                ) : null}
            </section>
            {inventoryStatus ? <p class="v2-muted v2-stash-status">{tr(inventoryStatus)}</p> : null}

            <details
                class="v2-loadout-section"
                open={panelOpen['game.inventory.stock'] ?? true}
                onToggle={(event) =>
                    onPanelOpenChange('game.inventory.stock', (event.currentTarget as HTMLDetailsElement).open)
                }
            >
                <summary class="v2-loadout-section-head">{tr('Stock')}</summary>
                <div class="v2-loadout-section-body">
                    <input
                        class="v2-wide-input v2-stash-filter"
                        placeholder={tr('Filter items by name / tier / tag')}
                        value={inventoryFilter}
                        onInput={(event) => onInventoryFilterChange((event.currentTarget as HTMLInputElement).value)}
                    />
                    <div class="v2-stash-rows">
                        {visibleGroups.map((group) => {
                            const item = group.item;
                            const sellable = canSellDirectly(item);
                            return (
                                <div key={group.key} class={`v2-stash-row ${tierClass(item.tier)}`}>
                                    <div class="v2-stash-row-thumb">
                                        {item.imageUrl ? (
                                            <img src={item.imageUrl} alt="" loading="lazy" />
                                        ) : (
                                            <span>{item.tier.slice(0, 1)}</span>
                                        )}
                                        {sellable ? (
                                            <button
                                                type="button"
                                                class={`v2-stash-row-sell-overlay${sellingItemId === item.id ? ' is-selling' : ''}`}
                                                disabled={busy || sellingItemId !== null}
                                                onClick={() => void onSellItem(item.id)}
                                            >
                                                {sellingItemId === item.id ? tr('Selling…') : tr('Sell')}
                                            </button>
                                        ) : null}
                                    </div>
                                    <div class="v2-stash-row-main">
                                        <strong>{item.name}</strong>
                                    </div>
                                    <div class="v2-stash-row-side">
                                        <div class="v2-stash-row-tags">
                                            <span class={`v2-tier ${tierClass(item.tier)}`}>{tr(item.tier)}</span>
                                            {item.canCraft ? (
                                                <span class="v2-tag v2-tag-warn">{tr('CRAFT')}</span>
                                            ) : null}
                                            {item.canUse ? <span class="v2-tag">{tr('USE')}</span> : null}
                                        </div>
                                        <span class="v2-stash-row-value">
                                            {item.sellPrice > 0 ? `${item.sellPrice.toLocaleString()} cr` : '—'}
                                            {group.quantity > 1 ? ` · ×${group.quantity}` : ''}
                                        </span>
                                    </div>
                                </div>
                            );
                        })}
                        {filteredGroups.length === 0 ? (
                            <div class="v2-stash-row v2-stash-row-empty">
                                <div class="v2-stash-row-main">
                                    <strong>{tr('No matching items.')}</strong>
                                </div>
                            </div>
                        ) : null}
                    </div>
                    {filteredGroups.length > visibleLimit ? (
                        <button type="button" disabled={busy} onClick={() => setVisibleLimit((value) => value + 200)}>
                            {tr('Show more ({count} remaining)', { count: filteredGroups.length - visibleLimit })}
                        </button>
                    ) : null}
                </div>
            </details>

            {!helperMode ? (
                <details
                    class="v2-loadout-section"
                    open={panelOpen['game.inventory.mail'] ?? true}
                    onToggle={(event) =>
                        onPanelOpenChange('game.inventory.mail', (event.currentTarget as HTMLDetailsElement).open)
                    }
                >
                    <summary class="v2-loadout-section-head">{tr('Mailbox')}</summary>
                    <div class="v2-loadout-section-body">
                        <div class="v2-stash-setting-row">
                            <div>
                                <strong>{tr('Auto collect mailbox')}</strong>
                                <p class="v2-muted">
                                    {tr('Automatically claim pending mailbox attachments on a timer.')}
                                </p>
                            </div>
                            <ToggleSwitch
                                checked={autoMailEnabled}
                                disabled={autoMailBusy}
                                label={tr('Auto collect mailbox')}
                                onChange={onToggleAutoMail}
                            />
                        </div>
                        <div class="v2-stash-setting-row">
                            <div>
                                <strong>{tr('Manual claim')}</strong>
                                <p class="v2-muted">{tr('Claim pending mailbox attachments now.')}</p>
                            </div>
                            <ActionButton
                                onAction={onClaimMailbox}
                                disabled={mailClaimBusy || autoMailBusy}
                                loadingLabel={tr('Claiming...')}
                                successLabel={tr('Claimed')}
                                errorLabel={tr('Claim failed')}
                            >
                                {tr('Claim now')}
                            </ActionButton>
                        </div>
                    </div>
                </details>
            ) : null}

            <details
                class="v2-loadout-section"
                open={panelOpen['game.inventory.sell'] ?? false}
                onToggle={(event) =>
                    onPanelOpenChange('game.inventory.sell', (event.currentTarget as HTMLDetailsElement).open)
                }
            >
                <summary class="v2-loadout-section-head">{tr('Batch sell')}</summary>
                <div class="v2-loadout-section-body">
                    <div class="v2-stash-sell-row">
                        <label class="v2-field">
                            <span>{tr('Tier')}</span>
                            <select
                                class={`v2-stash-select ${tierClass(sellTier)}`}
                                value={sellTier}
                                onInput={(event) =>
                                    onSellTierChange(
                                        (event.currentTarget as HTMLSelectElement).value as InventorySellTier,
                                    )
                                }
                            >
                                {SELL_TIERS.map((entry) => (
                                    <option key={entry.value} value={entry.value}>
                                        {tr(entry.label)}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <label class="v2-field">
                            <span>{tr('Tag')}</span>
                            <select
                                class="v2-stash-select"
                                value={sellTag}
                                onInput={(event) =>
                                    onSellTagChange(
                                        (event.currentTarget as HTMLSelectElement).value as InventorySellTag,
                                    )
                                }
                            >
                                {SELL_TAGS.map((entry) => (
                                    <option key={entry.value} value={entry.value}>
                                        {tr(entry.label)}
                                    </option>
                                ))}
                            </select>
                        </label>
                    </div>
                    {sellPreview ? (
                        <div class="v2-stash-preview">
                            <span>
                                {tr('Estimated income: {value} cr', { value: sellPreview.value.toLocaleString() })}
                                {tr(' · {stacks} stack(s) · {quantity} item(s)', {
                                    stacks: sellPreview.stacks,
                                    quantity: sellPreview.quantity,
                                })}
                            </span>
                            {sellPreview.protectedStacks > 0 ? (
                                <span class="v2-text-warn">
                                    {tr('{count} item(s) cannot be sold automatically ({value} cr).', {
                                        count: sellPreview.protectedStacks,
                                        value: sellPreview.protectedValue.toLocaleString(),
                                    })}
                                </span>
                            ) : null}
                        </div>
                    ) : null}
                    <ActionButton
                        className="v2-stash-sell-button"
                        onAction={onSellFilter}
                        disabled={busy || (sellPreview?.stacks ?? 0) === 0}
                        confirmLabel={tr('Confirm sell {count}', { count: sellPreview?.stacks ?? 0 })}
                        loadingLabel={tr('Selling...')}
                        successLabel={tr('Sold')}
                        errorLabel={tr('Sell failed')}
                    >
                        {tr('Sell')}
                    </ActionButton>
                </div>
            </details>

            <details
                class="v2-loadout-section"
                open={panelOpen['game.inventory.expansion'] ?? false}
                onToggle={(event) =>
                    onPanelOpenChange('game.inventory.expansion', (event.currentTarget as HTMLDetailsElement).open)
                }
            >
                <summary class="v2-loadout-section-head">{tr('Warehouse expansion service')}</summary>
                <div class="v2-loadout-section-body">
                    <StashExpansionPanel
                        specialists={specialists}
                        specialistError={specialistError}
                        busy={specialistBusy}
                        now={now}
                        autoRenew={autoRenew}
                        helperMode={helperMode}
                        onPurchase={onPurchaseSpecialist}
                        onRefresh={onRefreshInventory}
                    />
                </div>
            </details>
        </div>
    );
}
