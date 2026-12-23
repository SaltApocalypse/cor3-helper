import { z } from 'zod';
import { normalizeDroneRepairTarget, panelLayoutChangeSchema, settingsPatchSchema, settingsV1Schema, type SettingsPatch, type SettingsV1 } from '../../../contracts/storage.js';
import { ok, type Result } from '../../../kernel/result.js';
import type { CoreRuntime } from '../composition/core.js';
import type { AutomationRuntime } from '../composition/automation.js';
import { AUTO_DRONE_ALARM, AUTO_DRONE_RETRY_ALARM, AUTO_EXPEDITION_ALARM, AUTO_EXPEDITION_RETRY_ALARM, AUTO_MAIL_ALARM, AUTO_REFRESH_ALARM } from '../automation/alarm-ids.js';
import { hasEnabledAutomation } from '../automation/enabled.js';
import { mercDecisionAutoActive } from '../../../application/expeditions/decision-settings.js';
import { droneDecisionAutoActive } from '../../../application/drone/decision-settings.js';
import { alarmRoutes } from '../alarms.js';
import { InvalidDroneRepairSettings } from '../../../infrastructure/storage/settings-repository.js';

export interface SettingsHandlerDeps {
    readonly core: CoreRuntime;
    readonly automation: AutomationRuntime;
}

const settingsExportSchema = z.object({
    format: z.literal('cor3-helper-v2-settings'),
    version: z.string(),
    exportedAt: z.number().int().nonnegative(),
    settings: settingsV1Schema,
}).strict();

async function applySettingsPatch(deps: SettingsHandlerDeps, patch: SettingsPatch): Promise<Result<SettingsV1, { readonly code: string; readonly message: string }>> {
    const { core, automation } = deps;
    const current = await core.settings.get();
    let effective: SettingsPatch = patch;
    // Helper Mode is a hard lock: turning it on disables every automation in
    // the same write so the alarms and settings can never disagree. Keep a
    // snapshot of the user's automation switches so turning Helper Mode off
    // restores the previous setup, like v1.
    if (patch.helperMode === true && current.helperMode !== true) {
        effective = {
            ...effective,
            helperModeSaved: {
                autoJobsEnabled: current.autoJobsEnabled,
                autoFinishEnabled: current.autoFinishEnabled,
                autoDismissFailedJobsEnabled: current.autoDismissFailedJobsEnabled,
                autoJobServerRecoveryEnabled: current.autoJobServerRecoveryEnabled,
                autoDecryptEnabled: current.autoDecryptEnabled,
                autoIceWallEnabled: current.autoIceWallEnabled,
                autoSimpleDecryptEnabled: current.autoSimpleDecryptEnabled,
                autoDroneEnabled: current.autoDroneEnabled,
                droneDecisionAutoEnabled: current.droneDecisionAutoEnabled,
                autoExpeditionEnabled: current.autoExpeditionEnabled,
                mercDecisionAutoEnabled: current.mercDecisionAutoEnabled,
                autoStashRenewEnabled: current.autoStashRenewEnabled,
                mailAutoClaimEnabled: current.mailAutoClaimEnabled,
                dailyHackEnabled: current.dailyHackEnabled,
            },
        };
    }
    if (patch.helperMode === true) {
        effective = {
            ...effective,
            autoJobsEnabled: false,
            autoFinishEnabled: false,
            autoDismissFailedJobsEnabled: false,
            autoJobServerRecoveryEnabled: false,
            autoDroneEnabled: false,
            droneDecisionAutoEnabled: false,
            autoExpeditionEnabled: false,
            mercDecisionAutoEnabled: false,
            autoStashRenewEnabled: false,
            dailyHackEnabled: false,
            mailAutoClaimEnabled: false,
            autoDecryptEnabled: false,
            autoIceWallEnabled: false,
            autoSimpleDecryptEnabled: false,
        };
    }
    if (patch.helperMode === false
        && patch.helperModeConsent === true
        && patch.helperModeSaved === undefined
        && current.helperModeSaved) {
        effective = {
            ...current.helperModeSaved,
            ...effective,
            helperMode: false,
            helperModeSaved: null,
        };
    }
    const maxPrice = effective.mercMaxPrice !== undefined ? effective.mercMaxPrice : current.mercMaxPrice;
    const maxPriceEnabled = effective.mercMaxPriceEnabled ?? current.mercMaxPriceEnabled;
    if (maxPriceEnabled && maxPrice === null) {
        return {
            ok: false,
            error: {
                code: 'MERC_MAX_PRICE_REQUIRED',
                message: 'Set a maximum mercenary price before enabling the price cap',
            },
        };
    }
    let next: SettingsV1;
    try {
        next = await core.settings.update(effective);
    } catch (error) {
        if (!(error instanceof InvalidDroneRepairSettings)) throw error;
        return {
            ok: false,
            error: {
                code: 'DRONE_REPAIR_TARGET_INVALID',
                message: error.message,
            },
        };
    }
    if ('autoDecryptEnabled' in effective || 'autoIceWallEnabled' in effective || 'autoSimpleDecryptEnabled' in effective || 'helperMode' in effective) {
        void core.syncAutoSolvers(next);
    }
    if ('autoJobsIntervalMinutes' in effective || 'autoJobsEnabled' in effective || 'autoFinishEnabled' in effective || 'helperMode' in effective) {
        void automation.autoJobs.scheduleNextRefresh();
    }
    if ('autoFinishEnabled' in effective || 'helperMode' in effective) {
        await automation.autoFinish.onSettingsChanged(current, next);
    }
    if (!next.helperMode && hasEnabledAutomation(next)) {
        automation.scheduler.create(AUTO_REFRESH_ALARM, { periodInMinutes: 5 });
    } else {
        await automation.scheduler.clear(AUTO_REFRESH_ALARM);
    }
    if (effective.helperMode === true) {
        automation.autoJobs.cancel();
        automation.expedition.cancelRun();
        automation.autoFinish.requestCancel();
        await Promise.all(alarmRoutes(automation, core.logger).map((route) => automation.scheduler.clear(route.alarm)));
        core.logger.info('automation', 'Helper Mode enabled; all automation disabled');
    }
    if (patch.helperMode === false) {
        // Restored settings need their alarms back. Auto Jobs is scheduled by
        // scheduleNextAutoJobsRefresh above.
        await automation.expedition.releaseLeakedLease();
        if (next.autoDroneEnabled) automation.scheduler.create(AUTO_DRONE_ALARM, { periodInMinutes: next.autoDroneIntervalMinutes });
        if (next.autoExpeditionEnabled) automation.scheduler.create(AUTO_EXPEDITION_ALARM, { periodInMinutes: next.autoExpeditionIntervalMinutes });
        if (next.mailAutoClaimEnabled) automation.scheduler.create(AUTO_MAIL_ALARM, { periodInMinutes: 45 });
        if (next.dailyHackEnabled) void automation.daily.scheduleNext();
        core.logger.info('automation', 'Helper Mode disabled; previous automation settings restored', {
            autoJobs: next.autoJobsEnabled,
            autoFinish: next.autoFinishEnabled,
            autoDrone: next.autoDroneEnabled,
            droneDecisionAuto: next.droneDecisionAutoEnabled,
            autoExpedition: next.autoExpeditionEnabled,
            mercDecisionAuto: next.mercDecisionAutoEnabled,
            autoStashRenew: next.autoStashRenewEnabled,
            autoMail: next.mailAutoClaimEnabled,
            autoDaily: next.dailyHackEnabled,
        });
    }
    if (effective.autoExpeditionEnabled === false) {
        automation.expedition.cancelRun();
        await Promise.all([
            automation.scheduler.clear(AUTO_EXPEDITION_ALARM),
            automation.scheduler.clear(AUTO_EXPEDITION_RETRY_ALARM),
        ]);
    }
    if (effective.autoStashRenewEnabled === false) {
        await automation.stashRenew.reset();
    } else if (effective.autoStashRenewEnabled === true && !next.helperMode) {
        void automation.stashRenew.run();
    }
    const decisionSettingsChanged = 'mercDecisionAutoEnabled' in effective
        || 'mercDecisionPolicy' in effective
        || 'mercDecisionMode' in effective
        || 'autoExpeditionEnabled' in effective
        || 'helperMode' in effective;
    if (decisionSettingsChanged) {
        if (!next.autoExpeditionEnabled && (!mercDecisionAutoActive(next) || next.helperMode)) {
            await automation.scheduler.clear(AUTO_EXPEDITION_RETRY_ALARM);
        } else if (!next.helperMode && !next.autoExpeditionEnabled && mercDecisionAutoActive(next)) {
            void automation.expedition.run({ force: true });
        } else if (!next.helperMode && next.autoExpeditionEnabled && mercDecisionAutoActive(next)) {
            // Pick up a decision that may already be waiting.
            void automation.expedition.run({ force: true });
        }
    }
    if (effective.autoDroneEnabled === false) {
        await Promise.all([
            automation.scheduler.clear(AUTO_DRONE_ALARM),
            automation.scheduler.clear(AUTO_DRONE_RETRY_ALARM),
        ]);
    }
    const droneDecisionChanged = 'droneDecisionAutoEnabled' in effective
        || 'droneDecisionPolicy' in effective
        || 'droneDecisionMode' in effective
        || 'autoDroneEnabled' in effective
        || 'helperMode' in effective;
    if (droneDecisionChanged) {
        if (!next.autoDroneEnabled && (!droneDecisionAutoActive(next) || next.helperMode)) {
            await automation.scheduler.clear(AUTO_DRONE_RETRY_ALARM);
        } else if (!next.helperMode && droneDecisionAutoActive(next)) {
            void automation.drone.run();
        }
    }
    return ok(next);
}

export function registerSettingsHandlers(server: CoreRuntime['server'], deps: SettingsHandlerDeps): void {
    server.register('settings.get', z.object({}).strict(), async () => ok(await deps.core.settings.get()));
    server.register('settings.update', settingsPatchSchema, async (patch) => applySettingsPatch(deps, patch));
    server.register('settings.updatePanelLayout', panelLayoutChangeSchema, async (change) => {
        await deps.core.settings.updatePanelLayout(change);
        return ok(null);
    });
    server.register('settings.export', z.object({}).strict(), async () => ok({
        format: 'cor3-helper-v2-settings' as const,
        version: deps.core.appVersion(),
        exportedAt: Date.now(),
        settings: await deps.core.settings.get(),
    }));
    server.register('settings.import', z.object({ payload: z.unknown() }).strict(), async ({ payload }) => {
        const parsed = settingsExportSchema.safeParse(payload);
        if (!parsed.success) {
            return {
                ok: false,
                error: {
                    code: 'INVALID_SETTINGS_EXPORT',
                    message: parsed.error.issues[0]?.message ?? 'The file is not a COR3 Helper settings export',
                },
            };
        }
        // Keep the user in Helper Mode if the imported file came from a locked
        // profile; importing must never silently re-enable automation.
        const imported = parsed.data.settings.helperMode
            ? {
                ...parsed.data.settings,
                autoJobsEnabled: false,
                autoFinishEnabled: false,
                autoDroneEnabled: false,
                droneDecisionAutoEnabled: false,
                autoExpeditionEnabled: false,
                mercDecisionAutoEnabled: false,
                autoStashRenewEnabled: false,
                dailyHackEnabled: false,
                mailAutoClaimEnabled: false,
                autoDecryptEnabled: false,
                autoIceWallEnabled: false,
                autoSimpleDecryptEnabled: false,
            }
            : parsed.data.settings;
        // Old backups may predate the target field and carry threshold 100.
        const normalizedRepair = normalizeDroneRepairTarget(imported.droneRepairThreshold, imported.droneRepairTarget);
        const normalized = normalizedRepair.droneRepairThreshold === imported.droneRepairThreshold
            && normalizedRepair.droneRepairTarget === imported.droneRepairTarget
            ? imported
            : { ...imported, ...normalizedRepair };
        const result = await applySettingsPatch(deps, normalized);
        if (!result.ok) return result;
        deps.core.logger.info('settings', 'Settings imported from backup', {
            version: parsed.data.version,
            exportedAt: parsed.data.exportedAt,
        });
        return result;
    });
    server.register('settings.reset', z.object({}).strict(), async () => {
        const defaults = settingsV1Schema.parse({});
        const result = await applySettingsPatch(deps, defaults);
        if (!result.ok) return result;
        deps.core.logger.info('settings', 'Settings reset to defaults');
        return result;
    });
}
