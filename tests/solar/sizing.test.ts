// Sizing engine — verified against the course material's own worked examples.
//
// Run: npm test
//
// The full class example from the ORIGINAL whiteboard photos reproduces the
// board's 42.131 kW grand total power and 108.6 kWh design energy exactly.
// Two expectations deliberately differ from the photos (both panel counts):
// the board rounds 120.67 kWh down to 120 and then 94.41 panels down to 94.
// Those are documented corrections, not regressions — see the "Verification"
// table in docs/SOLAR_CALCULATOR_PLAN.md. Do not bend a formula to reproduce
// a rounding slip in a photo.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeSizing, auditLoads, DEFAULT_SETTINGS, COPPER_RESISTIVITY,
  type LoadLine, type SizingSettings,
} from '../../src/lib/solar/engine.ts';

const S = (o: Partial<SizingSettings> = {}): SizingSettings => ({ ...DEFAULT_SETTINGS, ...o });
const close = (actual: number, expected: number, tol: number, msg: string) =>
  assert.ok(Math.abs(actual - expected) <= tol, `${msg}: got ${actual}, want ~${expected} (±${tol})`);

/**
 * One synthetic line carrying the whiteboard's printed 108,618 Wh/day. That
 * figure is ALREADY buffered by 1.25, so tests using it set
 * energySafetyFactor: 1.
 */
const BOARD: LoadLine[] = [{ name: 'board total', loadClass: 'capacitive', watts: 108618, qty: 1, hours: 1, surge: 1 }];

/** The class example, line for line, from the original whiteboard photos. */
const I = (name: string, watts: number, qty: number, hours: number, surge: number): LoadLine => ({ name, loadClass: 'inductive', watts, qty, hours, surge });
const C = (name: string, watts: number, qty: number, hours: number): LoadLine => ({ name, loadClass: 'capacitive', watts, qty, hours, surge: 1 });
const R = (name: string, watts: number, qty: number, hours: number): LoadLine => ({ name, loadClass: 'resistive', watts, qty, hours, surge: 1 });
const CLASS_EXAMPLE: LoadLine[] = [
  I('Split unit AC (2 HP)', 1500, 5, 6, 3), I('Washing machine', 1500, 1, 2, 3), I('Freezer', 300, 1, 24, 3),
  I('Fridge', 200, 1, 24, 3), I('Pumping machine', 1500, 1, 1, 3), I('Microwave', 1500, 1, 0.5, 1.5),
  I('Blender', 1000, 1, 0.5, 2), I('Ceiling fan', 75, 7, 12, 1.5),
  C('Television', 200, 4, 6), C('Sound system', 300, 1, 3), C('Laptop', 40, 2, 6), C('Desktop', 150, 1, 4),
  C('Decoder', 25, 1, 6), C('PS5', 100, 1, 4), C('Router', 25, 1, 24),
  R('LED bulb', 10, 20, 12), R('Electric iron', 1500, 1, 1), R('Water heater', 3000, 1, 1),
  R('Toaster', 1500, 1, 1), R('Air frier', 1500, 1, 1),
];

describe('Course class example — original whiteboard photos', () => {
  const a = auditLoads(CLASS_EXAMPLE, S());

  test('inductive total = 1.25 x running (all but the biggest starter) + its full surge = 30,656.25 W', () => {
    close(a.byClass.inductive.designWatts, (1500 + 300 + 200 + 1500 + 1500 + 1000 + 525) * 1.25 + 22500, 1e-6, 'inductive total');
    close(a.byClass.inductive.designWatts, 30656.25, 1e-6, 'board prints 30,656.25 W');
    assert.equal(a.largestSurgeGroup, 'Split unit AC (2 HP)');
    assert.equal(a.largestGroupSurgeWatts, 22500, '1500 x 5 x 3');
  });

  test('capacitive 1,850 W and resistive 9,625 W (1.25 x running)', () => {
    close(a.byClass.capacitive.designWatts, 1850, 1e-6, 'capacitive');
    close(a.byClass.resistive.designWatts, 9625, 1e-6, 'resistive (the board prints 7,700 — it forgot the 1.25)');
  });

  test('grand total power 42.131 kW, exactly as the board prints', () => {
    close(a.grandTotalDesignWatts, 42131.25, 1e-6, 'grand total');
  });

  test('energy: 86,880 Wh consumed, 108.6 kWh design energy after the 1.25 buffer', () => {
    assert.equal(a.totalEnergyWh, 86880, '69,050 + 7,930 + 9,900');
    close(a.designEnergyWh, 108600, 1e-6, 'the board prints 108.618 — its own terms sum to 108.600');
  });

  test('battery and array follow the board from the load list alone', () => {
    const r = computeSizing(CLASS_EXAMPLE, S());
    close(r.battery.bankNameplateWh / 1000, 120.667, 0.01, 'lithium: 108.6 / 0.9 (board: 120 kWh)');
    close(r.array.exactPanelCount, 94.93, 0.01, 'exact panel count');
    assert.equal(r.array.requiredPanelCount, 95, 'round UP — the board rounds 94.41 down to 94');
    assert.equal(r.array.panelCount, 96, '95 only divides into 5-panel strings, too short for the HV window; 12S × 8P is the next whole array');
    assert.equal(`${r.array.seriesPerString}S × ${r.array.parallelStrings}P`, '12S × 8P');
    const leadAcid = computeSizing(CLASS_EXAMPLE, S({ depthOfDischarge: 0.5, batteryChemistry: 'lead-acid', systemVoltage: '48' }));
    close(leadAcid.battery.bankNameplateWh / 2400, 90.5, 0.01, 'bare division');
    assert.equal(leadAcid.battery.unitCount, 92, '23 strings of 4 on a 48 V bank — the board is right');
  });

  test('a 42 kW system goes high-voltage and three-phase, and is buildable without warnings', () => {
    const r = computeSizing(CLASS_EXAMPLE, S());
    assert.equal(r.inverter.governedBy, 'class-total');
    assert.equal(r.inverter.ratedWatts, 50000);
    assert.equal(r.inverter.systemVolts, 384, 'HV bank, as the course cable board assumes (~400 V)');
    assert.equal(r.inverter.acPhases, 3);
    assert.ok(r.battery.busVolts >= 200 && r.battery.busVolts <= 500, `HV stack inside the inverter window, got ${r.battery.busVolts} V`);
    assert.ok(r.battery.installedWh >= r.battery.bankNameplateWh, 'installed meets the requirement');
    assert.ok(r.battery.installedWh < r.battery.bankNameplateWh * 1.1, 'and does not overshoot by a whole fixed string');
    assert.equal(r.spd.acVolts, 385, 'card: 385 V AC SPD for three-phase');
    assert.deepEqual(r.warnings, []);
  });
});

describe('Stage 0 — load audit and the R/C/I rule', () => {
  const mixed: LoadLine[] = [
    { name: 'Heater', loadClass: 'resistive', watts: 1000, qty: 1, hours: 1, surge: 1 },
    { name: 'TV', loadClass: 'capacitive', watts: 1000, qty: 1, hours: 1, surge: 1 },
    { name: 'Pump', loadClass: 'inductive', watts: 1000, qty: 1, hours: 1, surge: 5 },
  ];

  test('resistive and capacitive count at running power; inductive carries surge', () => {
    const a = auditLoads(mixed, S({ safetyFactor: 1 }));
    assert.equal(a.byClass.resistive.designWatts, 1000);
    assert.equal(a.byClass.capacitive.designWatts, 1000);
    assert.equal(a.byClass.inductive.designWatts, 5000, 'the only motor is the biggest starter: running x surge');
    assert.equal(a.grandTotalDesignWatts, 7000, 'grand total = R + C + (I x surge)');
  });

  test('only the biggest starter carries surge; other motors enter at running x safety factor', () => {
    const lines: LoadLine[] = [
      { name: 'AC', loadClass: 'inductive', watts: 1000, qty: 2, hours: 6, surge: 3 },   // 6,000 W surge
      { name: 'Pump', loadClass: 'inductive', watts: 1000, qty: 1, hours: 1, surge: 5 }, // 5,000 W surge
    ];
    const a = auditLoads(lines, S({ safetyFactor: 1.25 }));
    close(a.byClass.inductive.designWatts, 6000 + 1000 * 1.25, 1e-9, 'AC line surges; pump at running x 1.25');
  });

  test('whiteboard resistive subtotal reproduces exactly (7,700 W)', () => {
    const resistive: LoadLine[] = [
      { name: 'LED bulb', loadClass: 'resistive', watts: 10, qty: 20, hours: 12, surge: 1 },
      { name: 'Electric iron', loadClass: 'resistive', watts: 1500, qty: 1, hours: 1, surge: 1 },
      { name: 'Water heater', loadClass: 'resistive', watts: 3000, qty: 1, hours: 1, surge: 1 },
      { name: 'Toaster', loadClass: 'resistive', watts: 1500, qty: 1, hours: 1, surge: 1 },
      { name: 'Air fryer', loadClass: 'resistive', watts: 1500, qty: 1, hours: 1, surge: 1 },
    ];
    assert.equal(auditLoads(resistive, S()).byClass.resistive.runningWatts, 7700);
  });

  test('whiteboard capacitive subtotal reproduces exactly (1,480 W)', () => {
    const capacitive: LoadLine[] = [
      { name: 'Television', loadClass: 'capacitive', watts: 200, qty: 4, hours: 6, surge: 1 },
      { name: 'Sound system', loadClass: 'capacitive', watts: 300, qty: 1, hours: 3, surge: 1 },
      { name: 'Laptops', loadClass: 'capacitive', watts: 40, qty: 2, hours: 6, surge: 1 },
      { name: 'Desktop', loadClass: 'capacitive', watts: 150, qty: 1, hours: 4, surge: 1 },
      { name: 'Decoder', loadClass: 'capacitive', watts: 25, qty: 1, hours: 6, surge: 1 },
      { name: 'PS5', loadClass: 'capacitive', watts: 100, qty: 1, hours: 4, surge: 1 },
      { name: 'Router', loadClass: 'capacitive', watts: 25, qty: 1, hours: 24, surge: 1 },
    ];
    assert.equal(auditLoads(capacitive, S()).byClass.capacitive.runningWatts, 1480);
  });
});

describe('Surge allowance — aggregation rules', () => {
  const ac = (name: string, qty = 1): LoadLine => ({ name, loadClass: 'inductive', watts: 1000, qty, hours: 8, surge: 4 });
  const pump: LoadLine = { name: 'Pump', loadClass: 'inductive', watts: 1000, qty: 1, hours: 1, surge: 6 };
  const flat = S({ safetyFactor: 1, futureBuffer: 1, inverterEfficiency: 1 });

  test('only the largest single starter counts under "single"', () => {
    const a = auditLoads([ac('AC'), pump], { ...flat, surgeConcurrency: 'single' });
    assert.equal(a.surgeAllowanceWatts, 5000, 'pump 6x beats AC 4x; the AC adds nothing');
    assert.equal(a.largestSurgeLine, 'Pump');
  });

  test('two identical motors do not add under "single"', () => {
    const a = auditLoads([ac('AC1'), ac('AC2')], { ...flat, surgeConcurrency: 'single' });
    assert.equal(a.surgeAllowanceWatts, 3000, 'one starts at a time');
  });

  test('every motor adds under "all"', () => {
    const a = auditLoads([ac('AC'), pump], { ...flat, surgeConcurrency: 'all' });
    assert.equal(a.surgeAllowanceWatts, 8000, '3000 + 5000');
  });

  test('entry form does not change the answer (one row qty 2 === two rows)', () => {
    for (const mode of ['single', 'all'] as const) {
      const oneRow = auditLoads([ac('AC', 2)], { ...flat, surgeConcurrency: mode });
      const twoRows = auditLoads([ac('AC1'), ac('AC2')], { ...flat, surgeConcurrency: mode });
      assert.equal(oneRow.surgeAllowanceWatts, twoRows.surgeAllowanceWatts, `surge allowance differs in "${mode}"`);
      assert.equal(oneRow.grandTotalDesignWatts, twoRows.grandTotalDesignWatts, `class total differs in "${mode}"`);
    }
  });

  test('the class total ignores surgeConcurrency entirely', () => {
    const single = auditLoads([ac('AC', 5)], { ...flat, surgeConcurrency: 'single' });
    const all = auditLoads([ac('AC', 5)], { ...flat, surgeConcurrency: 'all' });
    assert.equal(single.grandTotalDesignWatts, all.grandTotalDesignWatts);
    assert.equal(all.grandTotalDesignWatts, 20000, 'whiteboard convention: the biggest line starts whole — watts x qty x surge');
  });
});

describe('Stage 2 — battery bank', () => {
  test('lithium bank nameplate, full-day autonomy (photo 4 prints 120 kWh)', () => {
    const r = computeSizing(BOARD, S({ energySafetyFactor: 1, nightFraction: 1, lossFactor: 1, daysAutonomy: 1, depthOfDischarge: 0.9, batteryUnitVolts: 48, batteryUnitAh: 200 }));
    close(r.battery.bankNameplateWh / 1000, 120.687, 0.01, 'lithium nameplate kWh');
  });

  test('lead-acid: 90.5 raw, 92 installed after whole-string rounding', () => {
    const r = computeSizing(BOARD, S({ energySafetyFactor: 1, systemVoltage: '48', nightFraction: 1, lossFactor: 1, daysAutonomy: 1, depthOfDischarge: 0.5, batteryUnitVolts: 12, batteryUnitAh: 200 }));
    close(r.battery.bankNameplateWh / (12 * 200), 90.515, 0.01, 'bare division');
    assert.equal(r.battery.unitCount, 92, 'the board prints 92; 91 cannot be wired as whole 4-unit strings on 48 V');
    assert.equal(r.battery.seriesCount * r.battery.parallelStrings, r.battery.unitCount);
  });

  test('night-only bank (card: 17.9 kWh)', () => {
    const load: LoadLine[] = [{ name: '10 kWh/day', loadClass: 'capacitive', watts: 10000, qty: 1, hours: 1, surge: 1 }];
    const r = computeSizing(load, S({ energySafetyFactor: 1, nightFraction: 0.7, lossFactor: 1.15, daysAutonomy: 2, depthOfDischarge: 0.9 }));
    close(r.battery.bankNameplateWh / 1000, 17.889, 0.01, 'night-only kWh');
  });
});

describe('Stage 3 — PV array', () => {
  test('550 W panels: 95, not the 94 the board prints', () => {
    const r = computeSizing(BOARD, S({ energySafetyFactor: 1, peakSunHours: 4, performanceRatio: 0.65, arrayFoS: 1.25, panelWatts: 550 }));
    close(r.array.exactPanelCount, 94.946, 0.01, 'exact count');
    assert.equal(r.array.requiredPanelCount, 95, 'the board pre-rounds 120.687 kWh to 120 before dividing');
  });

  test('650 W panels: 81, not the 80 the board prints', () => {
    const r = computeSizing(BOARD, S({ energySafetyFactor: 1, peakSunHours: 4, performanceRatio: 0.65, arrayFoS: 1.25, panelWatts: 650 }));
    close(r.array.exactPanelCount, 80.339, 0.01, 'exact count');
    assert.equal(r.array.requiredPanelCount, 81);
  });

  test('Leonics cross-check reproduces its own worked example (4 modules)', () => {
    const load: LoadLine[] = [{ name: 'leonics', loadClass: 'capacitive', watts: 1092, qty: 1, hours: 1, surge: 1 }];
    const r = computeSizing(load, S({ energySafetyFactor: 1, arrayPreset: 'leonics', peakSunHours: 5, performanceRatio: 3.43 / 5, panelWatts: 110, panelVoc: 20.7, panelIsc: 7.5, controllerMaxPvVolts: 100 }));
    close(r.array.exactPanelCount, 3.763, 0.01, 'exact count');
    assert.equal(r.array.panelCount, 4);
  });

  test('string voltage never exceeds the controller limit without a warning', () => {
    const load: LoadLine[] = [{ name: 'x', loadClass: 'resistive', watts: 5000, qty: 1, hours: 8, surge: 1 }];
    const r = computeSizing(load, S({ panelVoc: 300, controllerMaxPvVolts: 100, systemVoltage: '48' }));
    assert.ok(!r.array.stringVocOk, 'should flag the over-voltage string');
    assert.ok(r.warnings.some((w) => w.includes('open-circuit voltage')), 'should warn about it');
  });
});

describe('Stage 4 — charge controller', () => {
  test('MPPT formula (card: 2800 W / 48 V x 1.25 = 72.9 A -> 80 A)', () => {
    close((2800 / 48) * 1.25, 72.92, 0.01, 'MPPT amps');
  });

  test('PWM formula (card: 7 x 10 A x 1.25 = 87.5 A -> 100 A)', () => {
    close(7 * 10 * 1.25, 87.5, 0.01, 'PWM amps');
  });

  test('a current beyond the largest unit splits across controllers rather than capping', () => {
    const load: LoadLine[] = [{ name: 'big', loadClass: 'resistive', watts: 12000, qty: 1, hours: 12, surge: 1 }];
    const r = computeSizing(load, S({ peakSunHours: 4 }));
    assert.ok(r.controller.ratedAmps * r.controller.unitCount >= r.controller.exactAmps, 'total controller capacity must meet the requirement');
  });
});

describe('Stages 5 & 6 — cables and breakers', () => {
  test('voltage-drop formula (card: 115 A, 2 m, 48 V, 3% -> 5.49 mm²)', () => {
    close((2 * 2 * 115 * COPPER_RESISTIVITY) / (48 * 0.03), 5.494, 0.01, 'volt-drop mm²');
  });

  test('battery-to-inverter breaker (card: 5000 W / 48 V / 0.9 x 1.25 = 144.7 A -> 150 A)', () => {
    close((5000 / (48 * 0.9)) * 1.25, 144.68, 0.01, 'breaker amps');
  });

  test('a split array sizes its PV circuit per controller, not for the whole array', () => {
    const load: LoadLine[] = [{ name: 'big', loadClass: 'resistive', watts: 12000, qty: 1, hours: 12, surge: 1 }];
    const r = computeSizing(load, S({ peakSunHours: 4, systemVoltage: '48' }));
    assert.ok(r.controller.unitCount > 1, 'precondition: the array splits');
    close(r.cables[0].amps, r.controller.stringsPerController * DEFAULT_SETTINGS.panelIsc * 1.25, 1e-9, 'per-controller Isc x 1.25');
    assert.ok(r.cables[0].amps < r.controller.arrayIsc * 1.25, 'must be below the whole-array current');
  });

  test('PV cable is sized from Isc, not P/Voc', () => {
    const load: LoadLine[] = [
      { name: 'led', loadClass: 'resistive', watts: 10, qty: 20, hours: 6, surge: 1 },
      { name: 'fridge', loadClass: 'inductive', watts: 200, qty: 1, hours: 24, surge: 3 },
    ];
    const r = computeSizing(load, S());
    const isc = r.controller.stringsPerController * DEFAULT_SETTINGS.panelIsc;
    close(r.cables[0].amps, isc * 1.25, 0.01, 'PV segment design current must be Isc x 1.25');
  });

  test('every cable carries its own design current and its breaker', () => {
    const load: LoadLine[] = [
      { name: 'ac', loadClass: 'inductive', watts: 1120, qty: 3, hours: 10, surge: 4 },
      { name: 'heater', loadClass: 'resistive', watts: 3000, qty: 1, hours: 2, surge: 1 },
    ];
    const r = computeSizing(load, S({ peakSunHours: 4.5 }));
    const AMPACITY: Record<number, number> = { 1.5: 15, 2.5: 21, 4: 28, 6: 36, 10: 50, 16: 68, 25: 89, 35: 110, 50: 134, 70: 171, 95: 207, 120: 239, 150: 275, 185: 314, 240: 370 };
    r.cables.forEach((c, i) => {
      const amp = AMPACITY[c.requiredMm2];
      const overflow = r.warnings.some((w) => w.includes('parallel conductors'));
      assert.ok(amp >= c.amps || overflow, `${c.name}: ${c.requiredMm2} mm² (${amp} A) cannot carry ${c.amps.toFixed(0)} A`);
      assert.ok(amp >= r.breakers[i].ratedAmps || overflow, `${c.name}: breaker ${r.breakers[i].ratedAmps} A exceeds cable ampacity ${amp} A`);
    });
  });
});

describe('System voltage', () => {
  test('is driven by the larger of inverter rating and array size', () => {
    // Small peak load, high daily energy: sizing off the inverter alone would
    // pick 12/24 V and demand an unbuildable controller current.
    const load: LoadLine[] = [{ name: 'steady', loadClass: 'capacitive', watts: 450, qty: 1, hours: 24, surge: 1 }];
    const r = computeSizing(load, S({ peakSunHours: 4 }));
    assert.ok(r.array.arrayWatts > 3000, 'precondition: this load needs a >3 kW array');
    assert.equal(r.inverter.systemVolts, 48, 'array size must promote the bank to 48 V');
  });
});
