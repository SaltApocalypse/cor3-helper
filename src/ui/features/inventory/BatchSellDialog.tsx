import { useEffect, useState } from 'preact/hooks';
import type { InventoryPreviewResult } from '../../../application/popup/portal.js';
import type { BridgeResult } from '../../../contracts/bridge.js';
import { ActionButton } from '../../components/ActionButton.js';
import { Modal } from '../../components/Modal.js';
import { useT } from '../../i18n-context.js';
import type { InventorySellTag, InventorySellTier } from '../../pages/InventoryPage.js';

export interface BatchSellDialogProps {
    readonly tier: InventorySellTier;
    readonly tag: InventorySellTag;
    readonly tagLabel: string;
    readonly onPreview: (tier: InventorySellTier, tag: InventorySellTag) => Promise<BridgeResult<InventoryPreviewResult>>;
    readonly onConfirm: (tier: InventorySellTier, tag: InventorySellTag, planKey: string) => Promise<string | null>;
    readonly onClose: () => void;
}

export function BatchSellDialog({ tier, tag, tagLabel, onPreview, onConfirm, onClose }: BatchSellDialogProps) {
    const tr = useT();
    const [preview, setPreview] = useState<InventoryPreviewResult | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [previewRequest, setPreviewRequest] = useState(0);
    const [selling, setSelling] = useState(false);

    useEffect(() => {
        let active = true;
        void onPreview(tier, tag).then((response) => {
            if (!active) return;
            if (response.ok) setPreview(response.value);
            else setError(response.error.message);
        }).catch(() => {
            if (active) setError('Could not load the sale preview.');
        });
        return () => { active = false; };
    }, [tier, tag, previewRequest, onPreview]);

    const confirm = async () => {
        if (!preview || preview.stacks === 0 || selling) return;
        setSelling(true);
        try {
            const failure = await onConfirm(tier, tag, preview.planKey);
            if (failure === null) {
                onClose();
                return;
            }
            setError(failure);
        } catch {
            setError('Sell failed');
        } finally {
            setSelling(false);
            setPreview(null);
        }
    };

    return (
        <Modal open title={tr('Review batch sale')} closeDisabled={selling} onClose={onClose}>
            <dl class="v2-sale-summary">
                <dt>{tr('Tier')}</dt>
                <dd>{tr(tier)}</dd>
                <dt>{tr('Tag')}</dt>
                <dd>{tagLabel}</dd>
            </dl>
            <div class="v2-stash-preview" role="status">
                {error ? <p class="v2-text-error">{tr(error)}</p> : null}
                {!preview && !error ? <p>{tr('Loading sale preview...')}</p> : null}
                {preview ? (
                    <>
                        <p>
                            {tr('Estimated income: {value} cr', { value: preview.value.toLocaleString() })}
                            {tr(' · {stacks} stack(s) · {quantity} item(s)', { stacks: preview.stacks, quantity: preview.quantity })}
                        </p>
                        {preview.stacks === 0 ? <p>{tr('No sellable items match the selected filters')}</p> : null}
                        {preview.protectedStacks > 0 ? (
                            <p class="v2-text-warn">
                                {tr('{count} item(s) cannot be sold automatically ({value} cr).', {
                                    count: preview.protectedStacks,
                                    value: preview.protectedValue.toLocaleString(),
                                })}
                            </p>
                        ) : null}
                    </>
                ) : null}
            </div>
            <div class="v2-actions">
                <ActionButton disabled={selling} onClick={onClose}>{tr('Cancel')}</ActionButton>
                {error ? (
                    <ActionButton onClick={() => {
                        setError(null);
                        setPreviewRequest((request) => request + 1);
                    }}>{tr('Refresh preview')}</ActionButton>
                ) : (
                    <ActionButton
                        tone="warning"
                        disabled={selling || !preview?.stacks}
                        onClick={() => void confirm()}
                    >
                        {selling ? tr('Selling...') : preview?.stacks ? tr('Confirm sell {count}', { count: preview.stacks }) : tr('Sell')}
                    </ActionButton>
                )}
            </div>
        </Modal>
    );
}
