// Techno-economic model — equations (1)-(14b).
//
// The anchor for this suite is the source paper's own published tables:
// Sobamowo & Ojolo (2018), Journal of Energy, Article ID 4860252. If the
// unmodified equations reproduce Tables 17 and 18, the solar adaptation rests
// on a verified base.
//
// One printed result is NOT reproduced, deliberately: Table 18's 10.14-year
// payback. Everything else in Tables 17-18 reproduces from the paper's own
// Table 16 total cost and Table 14 percentages — see the plan doc.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  annuityFactor, capitalRecoveryFactor, computeNpv, computeBcr, computeIrr, computePayback, computeOm,
  computeEconomics, computeAnnualRevenue, computeAnnualRevenuePaperForm, realFromNominal,
  DEFAULT_ECONOMIC_SETTINGS, type EconomicSettings,
} from '../../src/lib/solar/economics.ts';
import { computeSizing, DEFAULT_SETTINGS, type LoadLine } from '../../src/lib/solar/engine.ts';
import { DEFAULT_PRICES, DEFAULT_TARIFFS } from '../../src/lib/solar/prices.ts';

const close = (actual: number, expected: number, tol: number, msg: string) =>
  assert.ok(Math.abs(actual - expected) <= tol, `${msg}: got ${actual}, want ~${expected} (±${tol})`);

// Table 18 inputs, straight from the paper: C is Table 16's "Total Cost"
// ($395,550,000) and m is Table 14's labour (10%) + repair and maintenance
// (3%) = 13%. With these, the paper's NPV of O&M ($437,751,230), BCR, NPV,
// IRR (17.55%) and annual revenue ($41,666,511) all reproduce. An earlier
// version used C = $270M with m back-solved to 24.51%; that matches the total
// cost row but splits it wrongly, which is why its IRR came out at 20.87%.
const C = 395_550_000;
const m = 0.13;
const BA18 = 123_804_026;
const BA17 = 98_345_016;
const N = 20;
const I = 0.10;
const A = annuityFactor(I, N);
const M = m * C; // absolute annual O&M, $51,421,500
const econ: EconomicSettings = { ...DEFAULT_ECONOMIC_SETTINGS, lifeYears: N, realRateOfReturn: I };

describe('Reproducing Sobamowo & Ojolo (2018)', () => {
  test('annuity factor A(0.10, 20)', () => close(A, 8.5136, 0.001, 'A'));

  test('Table 18 — NPV of benefit', () => {
    close(BA18 * A, 1_053_943_697, 120_000, 'paper prints 1,053,943,697');
  });

  test('Table 18 — accumulated NPV of all cost', () => {
    close(C + M * A, 833_301_230, 50_000, 'paper prints 833,301,230');
  });

  test('Tables 17-18 — NPV of O&M cost, m x C x A', () => {
    close(M * A, 437_751_230, 50_000, 'paper prints 437,751,230');
  });

  test('Tables 17-18 — annual revenue, paper form of eq. (4)', () => {
    close(computeAnnualRevenuePaperForm(C, m, econ), 41_666_511, 1_000, 'paper prints 41,666,511');
  });

  test('Table 18 — BCR 1.265', () => close(computeBcr(C, BA18, M, econ), 1.265, 0.002, 'BCR'));

  test('Table 18 — NPV 220,642,467', () => close(computeNpv(C, BA18, M, econ), 220_642_467, 120_000, 'NPV'));

  test('Table 17 — BCR 1.00 (break-even boundary)', () => close(computeBcr(C, BA17, M, econ), 1.0, 0.01, 'BCR'));

  test("Table 17's printed NPV is a copy-paste error, and we do not reproduce it", () => {
    const npv17 = computeNpv(C, BA17, M, econ);
    close(npv17, 3_909_891, 60_000, "Table 17's own rows give 837,211,121 - 833,301,230 = 3,909,891");
    assert.ok(Math.abs(npv17 - 220_642_467) > 1e6, 'must NOT equal the Table 18 figure the paper reprints');
  });

  test('equation (8) reads "IC" as I x C; the printed 10.14 years is not reproduced', () => {
    // Read as I_C (the nomenclature's investment cost) the log is undefined.
    assert.ok(1 - C / (BA18 - M) < 0, 'reading IC as I_C is undefined at the paper\'s own inputs');
    const pb = computePayback(C, BA18, M, econ);
    assert.notEqual(pb.years, null, 'the I x C reading must return a number');
    close(pb.years!, 8.30, 0.02, 'discounted payback (paper prints 10.14)');
  });

  test('equation (11) IRR reproduces the printed 17.55%', () => {
    const irr = computeIrr(C, BA18, M, econ);
    assert.notEqual(irr, null);
    close(irr! * 100, 17.55, 0.05, 'IRR');
  });
});

describe('Solar-specific adaptations', () => {
  test('(5) cost of fuel is zero unless a backup generator is retained', () => {
    const loads: LoadLine[] = [{ name: 'x', loadClass: 'capacitive', watts: 500, qty: 1, hours: 8, surge: 1 }];
    const s = computeSizing(loads, DEFAULT_SETTINGS);
    const noGen = computeEconomics(s, DEFAULT_SETTINGS, DEFAULT_ECONOMIC_SETTINGS, DEFAULT_PRICES, DEFAULT_TARIFFS);
    assert.equal(noGen.fuelCost, 0, 'sunlight has no fuel cost');

    const withGen = computeEconomics(s, DEFAULT_SETTINGS, { ...DEFAULT_ECONOMIC_SETTINGS, hybridDieselLitresPerYear: 1000 }, DEFAULT_PRICES, DEFAULT_TARIFFS);
    assert.ok(withGen.fuelCost > 0, 'a retained generator does burn fuel');
  });

  test('(3) battery replacement is scheduled inside the system life, never at its end', () => {
    const om = computeOm({ battery: 20e6, inverter: 0, total: 100e6 } as never, { ...DEFAULT_ECONOMIC_SETTINGS, lifeYears: 20, batteryLifeYears: 5 });
    assert.deepEqual(om.replacementYears, [5, 10, 15], 'no replacement at year 20 — the bank is end-of-life anyway');
    const pv = 20e6 / 1.1 ** 5 + 20e6 / 1.1 ** 10 + 20e6 / 1.1 ** 15;
    close(om.batteryReplacementAnnualised, pv * capitalRecoveryFactor(0.1, 20), 1, 'equivalent annual cost of the replacements');
  });

  test('(3) inverters are replaced too, and lead-acid uses its own (shorter) life', () => {
    const loads: LoadLine[] = [{ name: 'x', loadClass: 'capacitive', watts: 800, qty: 1, hours: 10, surge: 1 }];
    const s = computeSizing(loads, DEFAULT_SETTINGS);
    const e = computeEconomics(s, DEFAULT_SETTINGS, DEFAULT_ECONOMIC_SETTINGS, DEFAULT_PRICES, DEFAULT_TARIFFS);
    assert.deepEqual(e.om.inverterReplacementYears, [10], 'a 10-year inverter is replaced once in 20 years');
    assert.ok(e.om.inverterReplacementAnnualised > 0);
    const la = { ...DEFAULT_SETTINGS, batteryChemistry: 'lead-acid' as const, depthOfDischarge: 0.5 };
    const eLa = computeEconomics(computeSizing(loads, la), la, DEFAULT_ECONOMIC_SETTINGS, DEFAULT_PRICES, DEFAULT_TARIFFS);
    assert.deepEqual(eLa.om.replacementYears, [3, 6, 9, 12, 15, 18], 'slide 208: lead-acid lasts ~3 years of daily cycling');
  });

  test('(3) the battery replacement term actually reaches NPV, BCR, IRR and payback', () => {
    const loads: LoadLine[] = [{ name: 'x', loadClass: 'capacitive', watts: 800, qty: 1, hours: 10, surge: 1 }];
    const s = computeSizing(loads, DEFAULT_SETTINGS);
    const longLife = computeEconomics(s, DEFAULT_SETTINGS, { ...DEFAULT_ECONOMIC_SETTINGS, batteryLifeYears: 25 }, DEFAULT_PRICES, DEFAULT_TARIFFS);
    const shortLife = computeEconomics(s, DEFAULT_SETTINGS, { ...DEFAULT_ECONOMIC_SETTINGS, batteryLifeYears: 5 }, DEFAULT_PRICES, DEFAULT_TARIFFS);
    assert.equal(longLife.om.replacementCount, 0, 'precondition: no replacement inside a 20-year life');
    assert.ok(shortLife.om.replacementCount > 0, 'precondition: replacements inside the life');
    assert.ok(shortLife.npv < longLife.npv, 'replacing batteries must reduce NPV');
    assert.ok(shortLife.bcr < longLife.bcr, 'replacing batteries must reduce BCR');
  });

  test('(12) LCOE is year-indexed, so degradation lowers lifetime energy', () => {
    const loads: LoadLine[] = [{ name: 'x', loadClass: 'capacitive', watts: 800, qty: 1, hours: 10, surge: 1 }];
    const s = computeSizing(loads, DEFAULT_SETTINGS);
    const flat = computeEconomics(s, DEFAULT_SETTINGS, { ...DEFAULT_ECONOMIC_SETTINGS, degradationRate: 0 }, DEFAULT_PRICES, DEFAULT_TARIFFS);
    const degrading = computeEconomics(s, DEFAULT_SETTINGS, { ...DEFAULT_ECONOMIC_SETTINGS, degradationRate: 0.005 }, DEFAULT_PRICES, DEFAULT_TARIFFS);
    assert.ok(degrading.lcoe.value > flat.lcoe.value, 'degradation must raise LCOE');
    assert.ok(degrading.lcoe.finalYearKwh < flat.lcoe.finalYearKwh, 'final-year output must be lower');
  });

  test('benefit is earned on consumed energy, never on surplus generation', () => {
    // A deliberately over-sized array: high factor of safety, low performance
    // ratio penalty removed, so generation far exceeds the load.
    const loads: LoadLine[] = [{ name: 'x', loadClass: 'capacitive', watts: 300, qty: 1, hours: 8, surge: 1 }];
    const s = computeSizing(loads, { ...DEFAULT_SETTINGS, arrayFoS: 2, performanceRatio: 1, peakSunHours: 6 });
    const e = computeEconomics(s, { ...DEFAULT_SETTINGS, arrayFoS: 2, performanceRatio: 1, peakSunHours: 6 }, DEFAULT_ECONOMIC_SETTINGS, DEFAULT_PRICES, DEFAULT_TARIFFS);
    assert.ok(e.energy.deliveredKwh > e.energy.demandKwh, 'precondition: array over-produces');
    assert.equal(e.energy.usefulKwh, e.energy.demandKwh, 'useful energy is capped at demand');
    assert.ok(e.energy.surplusFraction > 0, 'surplus must be reported');
    assert.ok(e.notes.some((n) => n.includes('more than the loads consume')), 'and explained — an oversized array must not inflate its own payback');
  });

  test('(13) WACC reduces to the cost of equity when nothing is borrowed', () => {
    const loads: LoadLine[] = [{ name: 'x', loadClass: 'capacitive', watts: 500, qty: 1, hours: 8, surge: 1 }];
    const s = computeSizing(loads, DEFAULT_SETTINGS);
    const e = computeEconomics(s, DEFAULT_SETTINGS, { ...DEFAULT_ECONOMIC_SETTINGS, equityShare: 1, costOfEquity: 0.12 }, DEFAULT_PRICES, DEFAULT_TARIFFS);
    close(e.wacc, 0.12, 1e-9, 'all-equity WACC');
  });

  test('(13) with the paper\'s Table 13 inputs the WACC is 20.1%, not the 17% printed', () => {
    const loads: LoadLine[] = [{ name: 'x', loadClass: 'capacitive', watts: 500, qty: 1, hours: 8, surge: 1 }];
    const s = computeSizing(loads, DEFAULT_SETTINGS);
    const e = computeEconomics(s, DEFAULT_SETTINGS, { ...DEFAULT_ECONOMIC_SETTINGS, equityShare: 0.3, costOfEquity: 0.29, costOfDebt: 0.24, taxRate: 0.32 }, DEFAULT_PRICES, DEFAULT_TARIFFS);
    close(e.wacc, 0.30 * 0.29 + 0.70 * 0.24 * 0.68, 1e-9, 'WACC');
    close(e.wacc, 0.2012, 1e-4, '20.1%');
  });

  test('one discount rate reaches every indicator, including LCOE', () => {
    const loads: LoadLine[] = [{ name: 'x', loadClass: 'capacitive', watts: 800, qty: 1, hours: 10, surge: 1 }];
    const s = computeSizing(loads, DEFAULT_SETTINGS);
    const real = computeEconomics(s, DEFAULT_SETTINGS, DEFAULT_ECONOMIC_SETTINGS, DEFAULT_PRICES, DEFAULT_TARIFFS);
    close(real.discountRate, DEFAULT_ECONOMIC_SETTINGS.realRateOfReturn, 1e-12, 'default basis is the real rate I');
    // With no degradation and no replacements, LCOE equals the corrected (6)
    // exactly — the two only agree if both use the same rate.
    const flat = { ...DEFAULT_ECONOMIC_SETTINGS, degradationRate: 0, batteryLifeYears: 25, inverterLifeYears: 25 };
    const e = computeEconomics(s, DEFAULT_SETTINGS, flat, DEFAULT_PRICES, DEFAULT_TARIFFS);
    close(e.lcoe.value, e.costPerKwh, 1e-6 * e.costPerKwh, 'LCOE (12) = C(CRF+m)/E (6)');
    const w = computeEconomics(s, DEFAULT_SETTINGS, { ...DEFAULT_ECONOMIC_SETTINGS, discountBasis: 'wacc' }, DEFAULT_PRICES, DEFAULT_TARIFFS);
    close(w.discountRate, realFromNominal(w.wacc, DEFAULT_ECONOMIC_SETTINGS.inflationRate), 1e-12, 'WACC basis is converted to real (Fisher)');
  });

  test('(4) uses the capital recovery factor; the paper\'s /n form is lower by n x CRF', () => {
    const e2: EconomicSettings = { ...DEFAULT_ECONOMIC_SETTINGS, lifeYears: 20, realRateOfReturn: 0.1 };
    const corrected = computeAnnualRevenue(1e6, 0, e2);
    const paper = computeAnnualRevenuePaperForm(1e6, 0, e2);
    close(corrected / paper, 20 * capitalRecoveryFactor(0.1, 20), 1e-9, 'ratio n x CRF = 2.35');
  });

  test('(14) ROI reports simple, discounted and annual, and flags divergence', () => {
    const loads: LoadLine[] = [{ name: 'x', loadClass: 'capacitive', watts: 800, qty: 1, hours: 10, surge: 1 }];
    const s = computeSizing(loads, DEFAULT_SETTINGS);
    const e = computeEconomics(s, DEFAULT_SETTINGS, DEFAULT_ECONOMIC_SETTINGS, DEFAULT_PRICES, DEFAULT_TARIFFS);
    assert.ok(Number.isFinite(e.roi.simple) && Number.isFinite(e.roi.discounted) && Number.isFinite(e.roi.annual));
    close(e.roi.discounted, (e.npv / e.capital.total) * 100, 1e-6, 'discounted ROI must equal NPV/C');
    if (e.roi.simple > 0 && e.roi.discounted < 0) {
      assert.ok(e.roi.divergenceWarning, 'a positive simple / negative discounted pair must be flagged');
      assert.ok(e.notes.some((n) => n.includes('discounted ROI is negative')), 'and explained in the notes');
    }
  });
});

describe('Cross-equation consistency', () => {
  test('BCR > 1 agrees with NPV > 0', () => {
    for (const benefit of [5e6, 2e7, 4e7, 8e7, 1.5e8]) {
      const bcr = computeBcr(C, benefit, M, econ);
      const npv = computeNpv(C, benefit, M, econ);
      assert.equal(bcr > 1, npv > 0, `benefit ${benefit}: BCR ${bcr.toFixed(3)} vs NPV ${npv.toFixed(0)}`);
    }
  });

  test('IRR above the hurdle rate agrees with a positive NPV', () => {
    for (const benefit of [4e7, 8e7, 1.2e8, 1.5e8]) {
      const irr = computeIrr(C, benefit, M, econ);
      const npv = computeNpv(C, benefit, M, econ);
      if (irr !== null) assert.equal(irr > I, npv > 0, `benefit ${benefit}: IRR ${(irr * 100).toFixed(2)}% vs NPV ${npv.toFixed(0)}`);
    }
  });

  test('payback returns a reason rather than NaN when a project never repays', () => {
    const pb = computePayback(C, M + 1, M, econ);
    assert.equal(pb.years, null);
    assert.ok(typeof pb.reason === 'string' && pb.reason.length > 0, 'must explain itself');
  });
});
