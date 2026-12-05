import type { SettingsV1 } from '../../contracts/storage.js';

type DecisionSettings = Pick<SettingsV1, 'mercDecisionAutoEnabled' | 'mercDecisionMode' | 'mercDecisionPolicy'>;

/**
 * The independent in-mission decision switch is a master gate. The selected
 * mode/policy still decides whether there is a rule to apply (`off` means the
 * user keeps manual control).
 */
export function mercDecisionAutoActive(settings: DecisionSettings): boolean {
    return settings.mercDecisionAutoEnabled
        && (settings.mercDecisionMode === 'score' || settings.mercDecisionPolicy !== 'off');
}
