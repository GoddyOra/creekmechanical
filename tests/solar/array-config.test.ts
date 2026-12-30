// PV string selection — the reported panel count must be a buildable array.
//
// Scenario: Victron SmartSolar MPPT 250/100 (250 V absolute maximum, 245 V
// start-up/operating maximum, 70 A maximum PV short-circuit current), JA Solar
// JAM72S30-550/MR panels, a 48 V bank and a 0 °C minimum module temperature.
// The load needs at least five panels.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { computeSizing, DEFAULT_SETTINGS, type LoadLine, type SizingSettings } from '../../src/lib/solar/engine.ts';

const FIVE_PANEL_LOAD: LoadLine[] = [{ name: 'steady', loadClass: 'capacitive', watts: 375, qty: 1, hours: 12, surge: 1 }];
const SCENARIO: SizingSettings = {
  ...DEFAULT_SETTINGS,
  systemVoltage: '48', panelWatts: 550, panelVoc: 49.9, panelIsc: 14, controllerMaxPvVolts: 250,
};

describe('PV string selection — regression', () => {
  test('the reported panel count equals series × parallel', () => {
    const { array } = computeSizing(FIVE_PANEL_LOAD, SCENARIO);
    assert.equal(Math.ceil(array.exactPanelCount), 5, 'precondition: the load needs five panels');
    assert.equal(
      array.panelCount, array.seriesPerString * array.parallelStrings,
      `reports ${array.panelCount} panels but wires ${array.seriesPerString}S × ${array.parallelStrings}P`
    );
  });

  test('five panels on 48 V are installed as six, 3S × 2P', () => {
    const { array } = computeSizing(FIVE_PANEL_LOAD, SCENARIO);
    assert.equal(`${array.seriesPerString}S × ${array.parallelStrings}P`, '3S × 2P');
    assert.equal(array.arrayWatts, 3300);
  });
});
