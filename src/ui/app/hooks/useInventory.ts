import { useCallback, useEffect, useState } from 'preact/hooks';
import type {
    InventoryItemView,
    InventorySummary,
    PopupPortal,
} from '../../../application/popup/portal.js';
import type { SpecialistPurchase, SpecialistState } from '../../../domains/specialists/model.js';
import type { TranslateSource } from '../../i18n-context.js';
import type { InventorySellTag, InventorySellTier } from '../../pages/InventoryPage.js';
import { useStashRenew, type StashRenewState } from './useStashRenew.js';

/**
 * Warehouse inventory, specialists and bulk selling (H8 phase 7).
 */

export interface InventoryState {
    readonly inventory: InventorySummary | null;
    readonly inventoryItems: readonly InventoryItemView[];
    readonly inventoryFilter: string;
    readonly setInventoryFilter: (value: string) => void;
    readonly inventoryStatus: string;
    readonly setInventoryStatus: (value: string) => void;
    readonly inventoryBusy: boolean;
    readonly inventorySorting: boolean;
    readonly specialists: SpecialistState | null;
    readonly specialistError: string | null;
    readonly specialistBusy: boolean;
    readonly stashRenew: StashRenewState;
    readonly sellTier: InventorySellTier;
    readonly sellTag: InventorySellTag;
    readonly sellingItemId: string | null;
    readonly loadInventory: () => Promise<void>;
    readonly refreshSpecialists: () => Promise<void>;
    readonly changeSellTier: (tier: InventorySellTier) => void;
    readonly changeSellTag: (tag: InventorySellTag) => void;
    readonly previewInventoryFilter: (tier: InventorySellTier, tag: InventorySellTag) => ReturnType<PopupPortal['previewInventoryFilter']>;
    readonly sellInventoryFilter: (tier: InventorySellTier, tag: InventorySellTag, planKey: string) => Promise<string | null>;
    readonly sellInventoryItem: (itemId: string) => Promise<void>;
    readonly purchaseSpecialist: (purchase: SpecialistPurchase) => Promise<void>;
    readonly sortInventory: () => Promise<boolean>;
}

export function useInventory(portal: PopupPortal, tt: TranslateSource): InventoryState {
    const [inventory, setInventory] = useState<InventorySummary | null>(null);
    const [inventoryItems, setInventoryItems] = useState<readonly InventoryItemView[]>([]);
    const [inventoryFilter, setInventoryFilter] = useState('');
    const [specialists, setSpecialists] = useState<SpecialistState | null>(null);
    const [specialistError, setSpecialistError] = useState<string | null>(null);
    const [sellingItemId, setSellingItemId] = useState<string | null>(null);
    const [inventoryStatus, setInventoryStatus] = useState('Inventory not loaded');
    const [inventoryBusy, setInventoryBusy] = useState(false);
    const [inventorySorting, setInventorySorting] = useState(false);
    const [specialistBusy, setSpecialistBusy] = useState(false);
    const [sellTier, setSellTier] = useState<InventorySellTier>('COMMON');
    const [sellTag, setSellTag] = useState<InventorySellTag>('none');
    // The backend owns the renewal alarm; the panel only polls its status.
    const stashRenew = useStashRenew(portal, true);

    const refreshSpecialists = useCallback(async () => {
        const response = await portal.specialistView();
        if (response.ok) {
            setSpecialists(response.value);
            setSpecialistError(null);
        } else {
            setSpecialistError(response.error.message);
        }
    }, [portal]);

    // A background renewal changes the term without the user pressing refresh.
    const lastRenewedAt = stashRenew.status?.last?.status === 'renewed'
        ? stashRenew.status.last.at
        : null;
    useEffect(() => {
        if (lastRenewedAt === null) return;
        void refreshSpecialists();
    }, [lastRenewedAt, refreshSpecialists]);

    const loadInventory = useCallback(async () => {
        setInventoryBusy(true);
        const [view, specialistResponse] = await Promise.all([portal.inventoryView(), portal.specialistView()]);
        if (specialistResponse.ok) {
            setSpecialists(specialistResponse.value);
            setSpecialistError(null);
        } else {
            // Do not fake an "unavailable" feature when the request itself
            // failed. Keep the last good data (if any) and surface the error.
            setSpecialistError(specialistResponse.error.message);
        }
        if (view.ok) {
            setInventory(view.value.summary);
            setInventoryItems(view.value.items);
            setInventoryStatus('');
        } else {
            setInventoryStatus(view.error.message);
        }
        setInventoryBusy(false);
    }, [portal]);

    useEffect(() => {
        void loadInventory();
    }, [loadInventory]);

    const previewInventoryFilter = useCallback((tier: InventorySellTier, tag: InventorySellTag) =>
        portal.previewInventoryFilter([tier], tag), [portal]);

    const sellInventoryFilter = useCallback(async (tier: InventorySellTier, tag: InventorySellTag, planKey: string): Promise<string | null> => {
        setInventoryBusy(true);
        try {
            const response = await portal.sellInventoryFilter([tier], tag, planKey);
            if (!response.ok) return response.error.message;
            const result = response.value;
            await loadInventory();
            setInventoryStatus(`${tt('Sold {stacks} stack(s), {quantity} item(s)', { stacks: result.soldStacks, quantity: result.soldQuantity })}: ${result.sellValue} cr${result.protectedStacks > 0 ? tt(' · {count} protected item(s) kept', { count: result.protectedStacks }) : ''}${result.failed.length > 0 ? tt(' · {count} failed', { count: result.failed.length }) : ''}${result.mailClaimed ? tt(' · mail claimed {count}', { count: result.mailClaimed }) : ''}`);
            return null;
        } finally {
            setInventoryBusy(false);
        }
    }, [portal, loadInventory, tt]);

    const sellInventoryItem = useCallback(async (itemId: string) => {
        if (sellingItemId !== null) return;
        setSellingItemId(itemId);
        const response = await portal.sellInventoryItem(itemId, 1);
        setInventoryStatus(response.ok
            ? tt('Sold {quantity} × {name} for {value} credits', { quantity: response.value.quantity, name: response.value.name, value: response.value.sellValue })
            : response.error.message);
        setSellingItemId(null);
        if (response.ok) await loadInventory();
    }, [portal, sellingItemId, loadInventory, tt]);

    const purchaseSpecialist = useCallback(async (purchase: SpecialistPurchase) => {
        setSpecialistBusy(true);
        try {
            const response = await portal.purchaseSpecialist(purchase);
            if (response.ok) {
                setInventoryStatus(tt('Purchase sent. Refreshing warehouse expansion...'));
                await new Promise((resolve) => setTimeout(resolve, 2000));
                await loadInventory();
            } else {
                setInventoryStatus(response.error.message);
            }
        } finally {
            setSpecialistBusy(false);
        }
    }, [portal, loadInventory, tt]);

    const sortInventory = useCallback(async (): Promise<boolean> => {
        setInventoryBusy(true);
        setInventorySorting(true);
        try {
            const response = await portal.sortOfficialInventory();
            if (!response.ok) return false;
            await loadInventory();
            return true;
        } finally {
            setInventorySorting(false);
            setInventoryBusy(false);
        }
    }, [portal, loadInventory]);

    return {
        inventory,
        inventoryItems,
        inventoryFilter,
        setInventoryFilter,
        inventoryStatus,
        setInventoryStatus,
        inventoryBusy,
        inventorySorting,
        specialists,
        specialistError,
        specialistBusy,
        stashRenew,
        sellTier,
        sellTag,
        sellingItemId,
        loadInventory,
        refreshSpecialists,
        changeSellTier: setSellTier,
        changeSellTag: setSellTag,
        previewInventoryFilter,
        sellInventoryFilter,
        sellInventoryItem,
        purchaseSpecialist,
        sortInventory,
    };
}
