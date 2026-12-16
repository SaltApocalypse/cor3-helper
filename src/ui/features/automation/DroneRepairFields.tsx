import { useRef, useState } from 'preact/hooks';
import type { SettingsV1 } from '../../../contracts/storage.js';
import { ActionButton } from '../../components/ActionButton.js';
import { useT } from '../../i18n-context.js';

type RepairSettings = Pick<SettingsV1, 'droneRepairThreshold' | 'droneRepairTarget'>;

export function parseRepairSettings(thresholdInput: string, targetInput: string):
    | { readonly value: RepairSettings }
    | { readonly field: 'threshold' | 'target' | 'both'; readonly message: string } {
    const threshold = Number(thresholdInput);
    const target = Number(targetInput);
    if (thresholdInput.trim() === '' || !Number.isInteger(threshold) || threshold < 0 || threshold > 100) {
        return { field: 'threshold', message: 'Enter a whole threshold percentage from 0 to 100.' };
    }
    if (targetInput.trim() === '' || !Number.isInteger(target) || target < 1 || target > 100) {
        return { field: 'target', message: 'Enter a whole target percentage from 1 to 100.' };
    }
    if (target <= threshold) {
        return { field: 'both', message: 'Repair target must be greater than the repair threshold.' };
    }
    return { value: { droneRepairThreshold: threshold, droneRepairTarget: target } };
}

interface DroneRepairFieldsProps {
    readonly threshold: number;
    readonly target: number;
    readonly onSave: (settings: RepairSettings) => Promise<{ readonly ok: boolean; readonly error?: string }>;
}

export function DroneRepairFields({ threshold, target, onSave }: DroneRepairFieldsProps) {
    const tr = useT();
    const [draft, setDraft] = useState<{ threshold?: string; target?: string }>({});
    const [error, setError] = useState<{ field?: 'threshold' | 'target' | 'both'; message: string } | null>(null);
    const [saving, setSaving] = useState(false);
    const inFlight = useRef(false);
    const thresholdInput = draft.threshold ?? String(threshold);
    const targetInput = draft.target ?? String(target);

    const edit = (field: 'threshold' | 'target', value: string) => {
        setDraft((current) => ({ ...current, [field]: value }));
        setError(null);
    };

    const submit = async () => {
        if (inFlight.current || (thresholdInput === String(threshold) && targetInput === String(target))) return;
        const parsed = parseRepairSettings(thresholdInput, targetInput);
        if (!('value' in parsed)) {
            setError(parsed);
            return;
        }
        inFlight.current = true;
        setSaving(true);
        setError(null);
        try {
            const result = await onSave(parsed.value);
            if (result.ok) setDraft({});
            else setError({ message: result.error ?? 'Setting update failed' });
        } catch {
            setError({ message: 'Setting update failed' });
        } finally {
            inFlight.current = false;
            setSaving(false);
        }
    };

    return (
        <form class="v2-drone-repair-form" noValidate onSubmit={(event) => { event.preventDefault(); void submit(); }}>
            <label class="v2-field">
                <span>{tr('Repair when durability is at or below')}</span>
                <input type="number" min={0} max={100} step={1} value={thresholdInput} disabled={saving}
                    aria-invalid={error?.field === 'threshold' || error?.field === 'both'}
                    onInput={(event) => edit('threshold', event.currentTarget.value)} />
            </label>
            <label class="v2-field">
                <span>{tr('Repair durability to')}</span>
                <input type="number" min={1} max={100} step={1} value={targetInput} disabled={saving}
                    aria-invalid={error?.field === 'target' || error?.field === 'both'}
                    onInput={(event) => edit('target', event.currentTarget.value)} />
            </label>
            {error ? <p class="v2-muted v2-text-error v2-expedition-field-error" role="alert">{tr(error.message)}</p> : null}
            <div class="v2-actions">
                <ActionButton type="submit" size="compact" disabled={saving || (thresholdInput === String(threshold) && targetInput === String(target))}>
                    {saving ? tr('Saving repair settings...') : tr('Save repair settings')}
                </ActionButton>
            </div>
        </form>
    );
}
