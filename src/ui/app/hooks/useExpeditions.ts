import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { AutoExpeditionStatus, PopupPortal } from '../../../application/popup/portal.js';
import type { SettingsPatch, SettingsV1 } from '../../../contracts/storage.js';
import type { ExpeditionOverview } from '../../../domains/expeditions/model.js';
import { expeditionRefreshDelayMs } from '../../../application/expeditions/view.js';
import type { PopupPage } from '../AppShell.js';
import { usePolling, usePollingLoop } from './usePolling.js';

/**
 * Mercenary expeditions and Auto Expedition (H8 phase 7).
 */

export interface ExpeditionsDeps {
    readonly activePage: PopupPage;
    readonly expeditionPanelOpen: boolean;
    readonly reportDetail: (message: string) => void;
    readonly reloadSettings: () => Promise<void>;
    readonly setSettings: (value: SettingsV1 | null) => void;
    readonly loadAutoDrone: () => Promise<void>;
}

export interface ExpeditionsState {
    readonly expeditions: ExpeditionOverview | null;
    readonly expeditionBusy: boolean;
    readonly autoExpedition: AutoExpeditionStatus | null;
    readonly loadExpeditions: () => Promise<void>;
    readonly loadAutoExpedition: () => Promise<void>;
    readonly respondDecision: (expeditionId: string, messageId: string, optionId: string) => Promise<string | null>;
    readonly toggleAutoExpedition: () => Promise<string | null>;
    readonly dismissDisableNotice: () => Promise<void>;
    readonly dismissPauseNotice: () => Promise<void>;
    readonly cancelMercPreparation: () => Promise<void>;
    readonly updateAutomationSettings: (patch: SettingsPatch) => Promise<{ readonly ok: boolean; readonly error?: string }>;
}

export function useExpeditions(portal: PopupPortal, deps: ExpeditionsDeps): ExpeditionsState {
    const { activePage, expeditionPanelOpen, reportDetail, reloadSettings, setSettings, loadAutoDrone } = deps;
    const [expeditions, setExpeditions] = useState<ExpeditionOverview | null>(null);
    const [expeditionBusy, setExpeditionBusy] = useState(false);
    const [autoExpedition, setAutoExpedition] = useState<AutoExpeditionStatus | null>(null);
    const [autoExpeditionInterval, setAutoExpeditionInterval] = useState(30);
    const latestOverview = useRef<ExpeditionOverview | null>(null);
    const latestStatus = useRef<AutoExpeditionStatus | null>(null);
    const statusPollInFlight = useRef<Promise<void> | null>(null);

    const loadExpeditions = useCallback(async () => {
        setExpeditionBusy(true);
        const response = await portal.expeditionView();
        if (response.ok) {
            latestOverview.current = response.value;
            setExpeditions(response.value);
        } else {
            reportDetail(response.error.message);
        }
        setExpeditionBusy(false);
    }, [portal, reportDetail]);

    const loadAutoExpedition = useCallback(async () => {
        const response = await portal.autoExpeditionStatus();
        if (response.ok) {
            latestStatus.current = response.value;
            setAutoExpedition(response.value);
            setAutoExpeditionInterval(response.value.intervalMinutes);
        }
    }, [portal]);

    const pollAutoExpedition = () => {
        statusPollInFlight.current ??= loadAutoExpedition().finally(() => { statusPollInFlight.current = null; });
        return statusPollInFlight.current;
    };

    useEffect(() => {
        void loadAutoExpedition();
    }, [loadAutoExpedition]);

    const toggleAutoExpedition = useCallback(async (): Promise<string | null> => {
        setExpeditionBusy(true);
        const response = autoExpedition?.enabled
            ? await portal.disableAutoExpedition()
            : await portal.enableAutoExpedition(autoExpeditionInterval);
        setExpeditionBusy(false);
        await Promise.all([loadAutoExpedition(), reloadSettings()]);
        return response.ok ? null : response.error.message;
    }, [portal, autoExpedition, autoExpeditionInterval, loadAutoExpedition, reloadSettings]);

    const dismissDisableNotice = useCallback(async () => {
        const response = await portal.dismissExpeditionDisableNotice();
        if (!response.ok) reportDetail(response.error.message);
        await loadAutoExpedition();
    }, [portal, loadAutoExpedition, reportDetail]);

    const dismissPauseNotice = useCallback(async () => {
        const response = await portal.dismissExpeditionPauseNotice();
        if (!response.ok) reportDetail(response.error.message);
        await loadAutoExpedition();
    }, [portal, loadAutoExpedition, reportDetail]);

    const cancelMercPreparation = useCallback(async () => {
        const response = await portal.cancelExpeditionPreparation();
        if (!response.ok) reportDetail(response.error.message);
        await loadAutoExpedition();
    }, [portal, loadAutoExpedition, reportDetail]);

    const respondDecision = useCallback(async (expeditionId: string, messageId: string, optionId: string): Promise<string | null> => {
        setExpeditionBusy(true);
        const response = await portal.respondExpeditionDecision(expeditionId, messageId, optionId);
        setExpeditionBusy(false);
        if (!response.ok) {
            reportDetail(response.error.message);
            return response.error.message;
        }
        await Promise.all([loadExpeditions(), loadAutoExpedition()]);
        return null;
    }, [portal, reportDetail, loadExpeditions, loadAutoExpedition]);

    const updateAutomationSettings = useCallback(async (patch: SettingsPatch): Promise<{ readonly ok: boolean; readonly error?: string }> => {
        const response = await portal.updateSettings(patch);
        if (!response.ok) {
            reportDetail(response.error.message);
            return { ok: false, error: response.error.message };
        }
        setSettings(response.value);
        await Promise.all([loadAutoExpedition(), loadAutoDrone()]);
        return { ok: true };
    }, [portal, loadAutoExpedition, loadAutoDrone, reportDetail, setSettings]);

    usePollingLoop(async () => {
        await Promise.all([loadExpeditions(), pollAutoExpedition(), loadAutoDrone()]);
        const overview = latestOverview.current;
        const status = latestStatus.current;
        return expeditionRefreshDelayMs({
            activeCount: overview?.active.length ?? 0,
            decisionCount: overview?.decisions.length ?? 0,
            preparation: Boolean(status?.preparation),
            running: status?.running ?? false,
            enabled: status?.enabled ?? false,
            paused: Boolean(status?.pauseNotice),
            nextActionAt: status?.nextActionAt ?? null,
        });
    }, {
        enabled: activePage === 'automation' && expeditionPanelOpen,
    });

    // While a mercenary preparation is in flight the card needs a fast status poll.
    usePolling(pollAutoExpedition, 1000, {
        enabled: activePage === 'automation' && Boolean(autoExpedition?.preparation),
        immediate: false,
    });

    return {
        expeditions,
        expeditionBusy,
        autoExpedition,
        loadExpeditions,
        loadAutoExpedition,
        respondDecision,
        toggleAutoExpedition,
        dismissDisableNotice,
        dismissPauseNotice,
        cancelMercPreparation,
        updateAutomationSettings,
    };
}
