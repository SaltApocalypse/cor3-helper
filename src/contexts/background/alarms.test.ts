import { describe, expect, it } from 'vitest';
import { alarmRoutes, automationAlarmNames, clearAutomationAlarms, qolAlarmRoutes } from './alarms.js';
import { AUTOMATION_ALARM_IDS, AUTO_PAGE_RELOAD_ALARM } from './automation/alarm-ids.js';
import type { AutomationRuntime } from './composition/automation.js';
import type { AutomationLogger } from '../../application/automation/ports.js';

const logger: AutomationLogger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };

describe('alarm route table', () => {
    // Route construction only closes over the runtime; it does not call it.
    const automation = {} as AutomationRuntime;

    it('declares every automation alarm exactly once', () => {
        const routes = alarmRoutes(automation, logger);
        const names = automationAlarmNames(routes);
        expect(new Set(names).size).toBe(names.length);
        expect([...names].sort()).toEqual(Object.values(AUTOMATION_ALARM_IDS).sort());
    });

    it('derives the Helper Mode clear list from the route table', async () => {
        const routes = alarmRoutes(automation, logger);
        const cleared: string[] = [];
        const scheduler = {
            create: () => undefined,
            clear: async (alarm: string) => { cleared.push(alarm); },
            get: async () => null,
        };
        await clearAutomationAlarms(scheduler, routes);
        expect(cleared.sort()).toEqual(Object.values(AUTOMATION_ALARM_IDS).sort());
    });

    it('keeps QoL scheduled page reload outside the Helper Mode clear list', () => {
        const qolRoutes = qolAlarmRoutes(automation, logger);
        expect(qolRoutes.map((route) => route.alarm)).toContain(AUTO_PAGE_RELOAD_ALARM);
        expect(Object.values(AUTOMATION_ALARM_IDS)).not.toContain(AUTO_PAGE_RELOAD_ALARM);
    });
});
