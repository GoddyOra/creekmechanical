// PV string selection — the reported panel count must be a buildable array.
//
// Scenario: Victron SmartSolar MPPT 250/100 (250 V absolute maximum, 245 V
// start-up/operating maximum, 70 A maximum PV short-circuit current), JA Solar
// JAM72S30-550/MR panels, a 48 V bank and a 0 °C minimum module temperature.
// The load needs at least five panels.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeSizing, auditLoads, sizeArray, stringLimits, voltsAtTemp, DEFAULT_SETTINGS,
  type LoadLine, type SizingSettings, type SystemVolts,
} from '../../src/lib/solar/engine.ts';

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

const S = (o: Partial<SizingSettings> = {}): SizingSettings => ({ ...SCENARIO, ...o });
/** A load needing exactly `n` panels under the scenario's 1,430 Wh/panel/day. */
const loadFor = (n: number): LoadLine[] => [{ name: 'n', loadClass: 'capacitive', watts: ((n - 0.5) * 1430) / 1.5625, qty: 1, hours: 1, surge: 1 }];
const wiring = (n: number, o: Partial<SizingSettings> = {}) => {
  const { array } = computeSizing(loadFor(n), S(o));
  return `${array.seriesPerString}S × ${array.parallelStrings}P`;
};

describe('PV string selection — engineering constraints', () => {
  test('Voc is corrected for temperature: 49.9 V becomes 53.33 V at 0 °C', () => {
    assert.ok(Math.abs(voltsAtTemp(49.9, -0.275, 0) - 53.3306) < 1e-3);
    assert.equal(voltsAtTemp(49.9, -0.275, 25), 49.9, 'no correction at the 25 °C rating point');
  });

  test('five in series is rejected: 266.7 V cold is over the 250/100 limit', () => {
    const cold = 5 * voltsAtTemp(49.9, -0.275, 0);
    assert.ok(cold > 250, 'even the absolute maximum is exceeded');
    // Raise only the voltage limit and 5S × 1P wins, so voltage is what rejected it.
    assert.equal(wiring(5, { controllerMaxPvVolts: 300 }), '5S × 1P');
  });

  test('one in series is rejected on 48 V but accepted on 12 V', () => {
    assert.equal(wiring(1), '2S × 1P', '42 V cannot charge a bank that absorbs at 57.6 V');
    assert.equal(wiring(1, { systemVoltage: '12' }), '1S × 1P');
  });

  test('the 245 V operating maximum governs, not the 250 V absolute maximum', () => {
    // Pick a panel that puts 4S at 246 V when cold: under 250, over 245.
    const voc = 246 / 4 / (1 + 0.00275 * 25);
    const { array } = computeSizing(loadFor(8), S({ panelVoc: voc }));
    assert.equal(array.stringVocLimit, 245);
    assert.equal(array.seriesPerString, 2, '4S × 2P would tie on panels with fewer strings, if it were allowed');
  });

  test('a colder site shortens the string', () => {
    const { array: mild } = computeSizing(loadFor(8), S({ panelVoc: 55 }));
    const { array: cold } = computeSizing(loadFor(8), S({ panelVoc: 55, minModuleTempC: -40 }));
    assert.equal(mild.seriesPerString, 4);
    assert.ok(cold.seriesPerString < 4);
  });

  test('no flat margin is stacked on the temperature correction', () => {
    const { array } = computeSizing(loadFor(8), S());
    assert.equal(array.seriesPerString, 4);
    assert.ok(array.stringVocCold > 200, 'above the old 0.8 × 250 V cap, and still inside the real limit');
    assert.ok(array.stringVocCold <= 245);
  });
});

describe('PV string selection — ranking', () => {
  test('fewest panels wins, even when it means more strings', () => {
    assert.equal(wiring(10), '2S × 5P', '10 panels beats 4S × 3P and 3S × 4P at 12');
  });
  test('ties go to fewer parallel strings', () => {
    assert.equal(wiring(12), '4S × 3P', 'not 3S × 4P or 2S × 6P');
  });
});

describe('PV string selection — controller current', () => {
  test('six panels fit one 100 A controller at 28 A of PV short-circuit current', () => {
    const r = computeSizing(FIVE_PANEL_LOAD, SCENARIO);
    assert.equal(r.controller.unitCount, 1);
    assert.equal(r.controller.ratedAmps, 100);
    assert.equal(r.controller.arrayIsc, 28);
    assert.deepEqual(r.warnings, []);
  });

  test('strings are shared so no controller sees more than its 70 A limit', () => {
    const r = computeSizing(loadFor(14), S());
    assert.ok(r.controller.arrayIsc > 70, 'precondition: too much for one');
    assert.ok(r.controller.unitCount > 1);
    assert.ok(r.controller.stringsPerController * 14 <= 70);
  });

  test('short-circuit current alone can force a split', () => {
    const r = computeSizing(loadFor(6), S({ controllerMaxPvIsc: 20 }));
    assert.equal(r.controller.unitCount, 2, '86 A of charge fits one unit; 28 A of PV current does not fit 20 A');
    assert.match(r.controller.reason, /short-circuit/);
  });

  test('no controller is asked for more than its 100 A rating, odd string included', () => {
    for (let n = 1; n <= 27; n++) {
      const r = computeSizing(loadFor(n), S());
      const perString = ((r.array.seriesPerString * 550) / 48) * 1.25;
      assert.ok(r.controller.ratedAmps <= 100, `${n} panels: ${r.controller.ratedAmps} A unit`);
      assert.ok(r.controller.ratedAmps >= perString * r.controller.stringsPerController, `${n} panels: busiest unit`);
      assert.ok(r.controller.unitCount * r.controller.stringsPerController >= r.array.parallelStrings, `${n} panels: every string has a home`);
    }
  });

  test('a string too powerful for one controller is not chosen', () => {
    const r = computeSizing(loadFor(4), S({ systemVoltage: '24' }));
    assert.equal(`${r.array.seriesPerString}S × ${r.array.parallelStrings}P`, '2S × 2P', '4S × 1P would need 115 A from one controller');
  });

  test('a panel whose own current is over the limit is flagged', () => {
    const r = computeSizing(FIVE_PANEL_LOAD, S({ controllerMaxPvIsc: 10 }));
    assert.ok(r.warnings.some((w) => w.includes('single string')));
  });
});

describe('PV string selection — nothing fits', () => {
  test('a controller window too narrow to charge the bank is flagged', () => {
    const r = computeSizing(FIVE_PANEL_LOAD, S({ controllerMaxPvVolts: 60 }));
    assert.equal(r.array.chargeVoltageOk, false);
    assert.ok(r.warnings.some((w) => w.includes('No string length works')));
  });

  test('when every chargeable string overloads the controller, the shortest is used and flagged', () => {
    const r = computeSizing(loadFor(4), S({ controllerMaxAmps: 10 }));
    assert.equal(r.array.seriesPerString, 2);
    assert.ok(r.warnings.some((w) => w.includes('largest controller allowed')));
  });

  test('a stale Vmp above the new Voc is corrected and reported', () => {
    const r = computeSizing(FIVE_PANEL_LOAD, S({ panelVoc: 38 }));
    assert.ok(r.warnings.some((w) => w.includes('Panel Vmp')));
  });
});

describe('PV string selection — sweep', () => {
  test('every result matches an exhaustive search', () => {
    let feasible = 0;
    for (const volts of [12, 24, 48, 384] as SystemVolts[])
      for (const maxPv of [100, 150, 250])
        for (const minT of [-20, 0, 15])
          for (const voc of [38, 49.9])
            for (let n = 1; n <= 60; n++) {
              const s = S({ controllerMaxPvVolts: maxPv, minModuleTempC: minT, panelVoc: voc, panelVmp: voc * 0.84 });
              const a = sizeArray(auditLoads(loadFor(n), s), s, stringLimits(s, volts), volts);
              const ctx = `${n} panels, ${volts} V bank, ${maxPv} V controller, ${minT} °C, Voc ${voc}`;
              assert.equal(a.requiredPanelCount, n, ctx);
              assert.equal(a.panelCount, a.seriesPerString * a.parallelStrings, ctx);
              assert.ok(a.panelCount >= n, ctx);

              const hv = volts === 384;
              const top = (hv ? 800 : maxPv) - 5;
              const run = hv ? 200 : volts * 1.2 + 1;
              const start = hv ? 200 : volts * 1.2 + 5;
              let want: [number, number] | null = null;
              for (let q = 1; q <= 80; q++)
                for (let p = 1; p <= 80; p++) {
                  if (q * p < n || q * voc * (1 - 0.00275 * (minT - 25)) > top) continue;
                  if (q * voc * 0.84 * (1 - 0.0035 * 45) < run || q * voc < start) continue;
                  if ((q * 550 * 1.25) / volts > (hv ? 250 : 100)) continue;
                  if (!want || q * p < want[0] * want[1] || (q * p === want[0] * want[1] && p < want[1])) want = [q, p];
                }
              assert.equal(a.stringVocOk && a.chargeVoltageOk, want !== null, ctx);
              if (want) { feasible++; assert.deepEqual([a.seriesPerString, a.parallelStrings], want, ctx); }
            }
    assert.ok(feasible > 2000, `the sweep must exercise real cases, got ${feasible}`);
  });
});
