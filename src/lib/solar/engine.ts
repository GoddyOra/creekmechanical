// Solar PV sizing engine — Stages 0-7 of docs/SOLAR_CALCULATOR_PLAN.md.
//
// Pure: no DOM, no fetch, no globals. Every constant is a named, overridable
// field on SizingSettings — nothing is inlined as a magic number.
//
// Verified against the course's own worked examples; see the verification
// table in the plan. The class example on the whiteboards (20 appliances)
// reproduces the board's 42.131 kW grand total power exactly and its
// 108.6 kWh design energy. Two outputs deliberately differ from the photos —
// both panel counts — because the board rounds intermediates (120.67 kWh ->
// 120 kWh, then 94.41 -> 94 panels, rounding DOWN). Do not "fix" those to
// match the photos.

import { type LoadClass, defaultSurge } from './catalog.ts';

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

export interface LoadLine {
  name: string;
  loadClass: LoadClass;
  /** Running watts per unit. */
  watts: number;
  qty: number;
  /** Hours of use per day. */
  hours: number;
  /** Start-up multiple of running watts. Ignored for R and C. */
  surge: number;
}

export type SurgeConcurrency = 'single' | 'all';
export type InverterBasis = 'largest-surge' | 'class-total';
/** Battery bus voltage. 'auto' picks from the system size; 384 V is a high-voltage (HV) bank. */
export type SystemVoltageSetting = 'auto' | '12' | '24' | '48' | '384';
export type SystemVolts = 12 | 24 | 48 | 384;
/** AC output phases. 'auto' goes three-phase above THREE_PHASE_ABOVE_W. */
export type AcPhasesSetting = 'auto' | '1' | '3';
export type ArrayPreset = 'whiteboard' | 'whatsapp' | 'leonics';
export type BatteryChemistry = 'lead-acid' | 'lithium';

export interface SizingSettings {
  /** Future-buffer multiplier on the design load total. Course: 1.25. */
  safetyFactor: number;
  /**
   * Future-buffer multiplier on DAILY ENERGY for sizing the battery and array.
   * Course: 1.25 — the boards multiply each class's energy by 1.25
   * (69,050 + 7,930 + 9,900 = 86,880 Wh -> 108.6 kWh "Grand Total Energy
   * needed"). Economics still earns benefit on the unbuffered consumption.
   */
  energySafetyFactor: number;
  /** Extra buffer applied to the inverter continuous rating. Card: 1.2. */
  futureBuffer: number;
  /** Inverter conversion efficiency. Card: 85-95%. */
  inverterEfficiency: number;
  /**
   * How much start-up surge the inverter must cover, across the WHOLE load
   * list (not within one line).
   *
   * 'single' (default): only the largest single unit's surge excess anywhere
   *   in the list. Two identical motors do not add — one starts at a time.
   * 'all': every inductive unit's surge excess summed, for a block cold-start
   *   after a grid outage.
   *
   * This affects only the inverter's surge branch. The R/C/I class total
   * always counts every inductive unit at full surge, per the course.
   */
  surgeConcurrency: SurgeConcurrency;
  /**
   * Which figure sizes the inverter.
   * 'largest-surge' (default): continuous load plus the single largest motor
   *   surge — one motor starts at a time, which is what actually happens.
   * 'class-total' (default, the course's method): the R/C/I grand total —
   *   running power x safety factor plus the full surge of the single
   *   biggest-starting appliance line. This is the card's shortcut formula
   *   "(running x 1.25) + biggest motor surge", applied per class.
   */
  inverterBasis: InverterBasis;
  /** Battery bus voltage. 'auto' = 12/24/48 V up to 15 kW, 384 V HV above. */
  systemVoltage: SystemVoltageSetting;
  /** AC output: single or three phase. 'auto' = three-phase above 15 kW. */
  acPhases: AcPhasesSetting;
  /** Line-to-line voltage for three-phase AC. Nigeria: 400-415 V. */
  acLineVolts: number;

  /** Fraction of daily energy drawn from the battery. 1.0 = full-day autonomy. */
  nightFraction: number;
  /** Inverter + wiring loss multiplier on stored energy. Card: 1.15. */
  lossFactor: number;
  /** Days of autonomy. 0.5-1 grid-tied with backup, 2-3 off-grid. */
  daysAutonomy: number;
  batteryChemistry: BatteryChemistry;
  /** Depth of discharge. 0.5 lead-acid, 0.8-0.9 lithium. */
  depthOfDischarge: number;
  /** Nominal volts of one battery unit. */
  batteryUnitVolts: number;
  /** Amp-hours of one battery unit. */
  batteryUnitAh: number;

  /** Array over-sizing factor of safety. Course: 1.25. */
  arrayFoS: number;
  /** Performance ratio. Whiteboard: 0.65. */
  performanceRatio: number;
  arrayPreset: ArrayPreset;
  /** Peak sun hours per day for the site. */
  peakSunHours: number;
  /** Rated watts of one panel. Default 550 W per the course example. */
  panelWatts: number;
  /** Open-circuit volts of one panel at 25 °C, for string and SPD limits. */
  panelVoc: number;
  /** Maximum-power volts of one panel at 25 °C, for the charging check. */
  panelVmp: number;
  /** Short-circuit amps of one panel, for PWM and breaker sizing. */
  panelIsc: number;
  /** Voc temperature coefficient, % per °C (negative: colder is higher). */
  panelVocTempCoeff: number;
  /** Vmp temperature coefficient, % per °C. Approximated by the Pmax figure. */
  panelVmpTempCoeff: number;
  /** Coldest module temperature at the site, °C — sets the highest Voc. */
  minModuleTempC: number;
  /** Hottest module temperature at the site, °C — sets the lowest Vmp. */
  maxModuleTempC: number;

  /** Absolute max PV input volts of the controller (12/24/48 V systems). */
  controllerMaxPvVolts: number;
  /** Max PV short-circuit amps one controller accepts. */
  controllerMaxPvIsc: number;
  /** Rated charge amps of the largest controller to use (not HV hybrids). */
  controllerMaxAmps: number;
  /** Max PV input volts of a high-voltage hybrid inverter's MPPT. */
  hvControllerMaxPvVolts: number;
  /** Lowest PV volts at which that MPPT works; check the inverter's sheet. */
  hvControllerMinPvVolts: number;

  /** Allowed voltage drop, DC side. Card: 3%. */
  dcDropLimit: number;
  /** Allowed voltage drop, AC side. Card: 5%. */
  acDropLimit: number;
  /** Mains voltage. Nigeria: 220-230 V. */
  acVolts: number;
  /** One-way cable run lengths in metres. */
  runLengths: { pvToController: number; controllerToBattery: number; batteryToInverter: number; inverterToLoads: number };

  /** High-lightning site (Port Harcourt and similar) -> Type 1+2, 60 kA. */
  highLightning: boolean;
}

export const DEFAULT_SETTINGS: SizingSettings = {
  safetyFactor: 1.25,
  energySafetyFactor: 1.25,
  futureBuffer: 1.2,
  inverterEfficiency: 0.9,
  surgeConcurrency: 'single',
  inverterBasis: 'class-total',
  systemVoltage: 'auto',
  acPhases: 'auto',
  acLineVolts: 400,

  // Whiteboard photo 4: full-day autonomy, energy / DoD. The WhatsApp card's
  // night-only method is 0.7 / 1.15 — both are one formula, see the plan.
  nightFraction: 1,
  lossFactor: 1,
  daysAutonomy: 1,
  batteryChemistry: 'lithium',
  depthOfDischarge: 0.9,
  // 12 V divides evenly into every system voltage the tool can pick (12/24/48),
  // so it never produces a bank that can't be wired. Larger systems normally
  // use 48 V units — change this once the system voltage is known to be 48 V.
  batteryUnitVolts: 12,
  batteryUnitAh: 200,

  arrayFoS: 1.25,
  performanceRatio: 0.65,
  arrayPreset: 'whiteboard',
  peakSunHours: 4,
  panelWatts: 550,
  // JA Solar JAM72S30-550/MR.
  panelVoc: 49.9,
  panelVmp: 41.96,
  panelIsc: 14,
  panelVocTempCoeff: -0.275,
  panelVmpTempCoeff: -0.35,
  minModuleTempC: 0,
  maxModuleTempC: 70,

  // Victron SmartSolar MPPT 250/100: 250 V absolute max, 70 A max PV Isc,
  // 100 A charge current.
  controllerMaxPvVolts: 250,
  controllerMaxPvIsc: 70,
  controllerMaxAmps: 100,
  hvControllerMaxPvVolts: 800,
  hvControllerMinPvVolts: 200,

  dcDropLimit: 0.03,
  acDropLimit: 0.05,
  acVolts: 220,
  runLengths: { pvToController: 10, controllerToBattery: 3, batteryToInverter: 2, inverterToLoads: 15 },

  highLightning: false,
};

// ---------------------------------------------------------------------------
// Standard sizes — every result rounds UP to one of these
// ---------------------------------------------------------------------------

export const INVERTER_SIZES_W = [1000, 1500, 2000, 3000, 3500, 5000, 7500, 10000, 15000, 20000, 30000, 40000, 50000, 60000];

/**
 * Above this rating a single 48 V bus stops being buildable as one circuit
 * (15 kW / 48 V / 0.9 x 1.25 = 434 A), so 'auto' moves to a high-voltage bank
 * and three-phase output. The course's own cable board sizes its 42 kW
 * example on a ~400 V battery bank.
 */
export const HIGH_VOLTAGE_ABOVE_W = 15000;
export const THREE_PHASE_ABOVE_W = 15000;
/** Nominal label for a high-voltage bank; 384 V divides by 12, 24 and 48 V units. */
export const HV_BUS_VOLTS = 384;
/**
 * A high-voltage bank is not fixed at 384 V: the stack is built from as many
 * modules in series as the inverter's battery window allows, so the installed
 * capacity can track the requirement instead of jumping in 76.8 kWh strings.
 */
export const HV_BUS_MIN_VOLTS = 200;
export const HV_BUS_MAX_VOLTS = 500;
export const CONTROLLER_SIZES_A = [10, 20, 30, 40, 60, 80, 100, 125, 150, 200, 250];
export const CABLE_SIZES_MM2 = [1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95, 120, 150, 185, 240];
export const BREAKER_SIZES_A = [10, 16, 20, 25, 32, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630];
export const SPD_DC_VOLTS = [500, 600, 800, 1000, 1500];

/** Copper resistivity in ohm-mm2/m, per the course card. */
export const COPPER_RESISTIVITY = 0.0172;

/**
 * Current-carrying capacity of copper cable in free air, amps by mm2.
 * Conservative figures — the cable must satisfy BOTH this and voltage drop.
 */
const AMPACITY_TABLE: Array<{ mm2: number; amps: number }> = [
  { mm2: 1.5, amps: 15 }, { mm2: 2.5, amps: 21 }, { mm2: 4, amps: 28 },
  { mm2: 6, amps: 36 }, { mm2: 10, amps: 50 }, { mm2: 16, amps: 68 },
  { mm2: 25, amps: 89 }, { mm2: 35, amps: 110 }, { mm2: 50, amps: 134 },
  { mm2: 70, amps: 171 }, { mm2: 95, amps: 207 }, { mm2: 120, amps: 239 },
  { mm2: 150, amps: 275 }, { mm2: 185, amps: 314 }, { mm2: 240, amps: 370 },
];

function roundUpTo(value: number, sizes: number[]): number {
  for (const size of sizes) if (size >= value - 1e-9) return size;
  return sizes[sizes.length - 1];
}

function ampacityMm2(amps: number): number {
  for (const row of AMPACITY_TABLE) if (row.amps >= amps) return row.mm2;
  return AMPACITY_TABLE[AMPACITY_TABLE.length - 1].mm2;
}

// ---------------------------------------------------------------------------
// Stage 0 — load audit
// ---------------------------------------------------------------------------

export interface ClassSubtotal {
  loadClass: LoadClass;
  runningWatts: number;
  /** Running watts for R and C; running x surge for I. */
  designWatts: number;
  energyWh: number;
  lineCount: number;
}

export interface LoadAudit {
  lines: Array<LoadLine & { runningWatts: number; designWatts: number; energyWh: number; surgeWatts: number; surgeExcessPerUnit: number; surgeExcessAll: number }>;
  byClass: Record<LoadClass, ClassSubtotal>;
  /** Sum of running watts across every class, no surge. */
  totalRunningWatts: number;
  /**
   * The course's "Grand Total Power" (whiteboard photos 1-4):
   *
   *   R, C:  safetyFactor x running power
   *   I:     safetyFactor x running power of every inductive line EXCEPT the
   *          biggest starter  +  that line's full surge (watts x qty x surge)
   *
   * The original inductive photo: [(1500+300+200+1500+1500+1000+525) x 1.25]
   * + 22,500 = 30,656.25 W, the 5 x 1.5 kW AC line being the biggest starter
   * (its 7,500 W running is crossed out on the board because its surge
   * already contains it). With R = 9,625 W and C = 1,850 W this gives the
   * board's 42.131 kW exactly.
   *
   * It does NOT depend on `surgeConcurrency`. Identical rows ("AC1", "AC2")
   * are grouped before the biggest starter is chosen, so typing "AC x2" as
   * one row or two gives the same answer.
   */
  grandTotalDesignWatts: number;
  /** Actual daily consumption, Wh — what the economics earn benefit on. */
  totalEnergyWh: number;
  /** Daily energy for SIZING: totalEnergyWh x energySafetyFactor. */
  designEnergyWh: number;
  /** The appliance group whose full surge enters the inductive class total. */
  largestSurgeGroup: string | null;
  /** That group's full surge power, W (watts x qty x surge). */
  largestGroupSurgeWatts: number;
  /**
   * Surge allowance added to the inverter's continuous load — the EXTRA draw
   * above running power, not the full surge.
   *
   * 'single': the largest single unit's excess anywhere in the list. Two
   *   identical motors do not add, because only one starts at a time.
   * 'all': every inductive unit's excess summed, for a block cold-start.
   */
  surgeAllowanceWatts: number;
  /** Which line set the allowance under 'single'. Null under 'all'. */
  largestSurgeLine: string | null;
}

export function auditLoads(lines: LoadLine[], settings: SizingSettings): LoadAudit {
  const byClass: Record<LoadClass, ClassSubtotal> = {
    resistive: { loadClass: 'resistive', runningWatts: 0, designWatts: 0, energyWh: 0, lineCount: 0 },
    capacitive: { loadClass: 'capacitive', runningWatts: 0, designWatts: 0, energyWh: 0, lineCount: 0 },
    inductive: { loadClass: 'inductive', runningWatts: 0, designWatts: 0, energyWh: 0, lineCount: 0 },
  };

  const sf = settings.safetyFactor;
  const detailed = lines.map((line) => {
    const inductive = line.loadClass === 'inductive';
    const surge = inductive ? Math.max(1, line.surge) : 1;

    const runningWatts = line.watts * line.qty;
    // Full inrush draw of the whole line, every unit starting.
    const surgeWatts = line.watts * surge * line.qty;
    const energyWh = runningWatts * line.hours;

    // Excess above running — what the inverter must supply on top of the
    // continuous load. Per one unit, and for the whole line.
    const surgeExcessPerUnit = inductive ? line.watts * (surge - 1) : 0;
    const surgeExcessAll = surgeExcessPerUnit * line.qty;

    // designWatts is filled in below, once the biggest starter is known.
    return { ...line, runningWatts, designWatts: 0, energyWh, surgeWatts, surgeExcessPerUnit, surgeExcessAll };
  });

  // Group identical inductive appliances (same name ignoring a trailing
  // number, same watts, same surge) so "AC1" + "AC2" behaves like "AC x2".
  const groupKey = (l: LoadLine) =>
    `${l.name.toLowerCase().trim().replace(/[\s#_.-]*\(?\d+\)?$/, '')}|${l.watts}|${Math.max(1, l.surge)}`;
  const groupSurge = new Map<string, number>();
  for (const l of detailed) {
    if (l.loadClass !== 'inductive') continue;
    const k = groupKey(l);
    groupSurge.set(k, (groupSurge.get(k) ?? 0) + l.surgeWatts);
  }
  let largestKey: string | null = null;
  let largestGroupSurgeWatts = 0;
  for (const [k, w] of groupSurge) {
    if (w > largestGroupSurgeWatts) { largestKey = k; largestGroupSurgeWatts = w; }
  }

  for (const l of detailed) {
    const inBiggestStarter = l.loadClass === 'inductive' && largestKey !== null && groupKey(l) === largestKey;
    // The biggest starter enters at full surge (it already contains its own
    // running power, which is why the board crosses that running figure out);
    // everything else enters at running power x safety factor.
    l.designWatts = inBiggestStarter ? l.surgeWatts : l.runningWatts * sf;
    const bucket = byClass[l.loadClass];
    bucket.runningWatts += l.runningWatts;
    bucket.designWatts += l.designWatts;
    bucket.energyWh += l.energyWh;
    bucket.lineCount += 1;
  }
  const largestSurgeGroup = largestKey === null
    ? null
    : detailed.find((l) => l.loadClass === 'inductive' && groupKey(l) === largestKey)?.name ?? null;

  // The surge allowance is computed ACROSS the whole list, not within a line,
  // so splitting "2 x AC" into two rows gives the same answer as one row.
  let surgeAllowanceWatts = 0;
  let largestSurgeLine: string | null = null;
  if (settings.surgeConcurrency === 'all') {
    surgeAllowanceWatts = detailed.reduce((sum, l) => sum + l.surgeExcessAll, 0);
  } else {
    for (const l of detailed) {
      if (l.surgeExcessPerUnit > surgeAllowanceWatts) {
        surgeAllowanceWatts = l.surgeExcessPerUnit;
        largestSurgeLine = l.name;
      }
    }
  }

  const totalRunningWatts = detailed.reduce((s, l) => s + l.runningWatts, 0);
  const totalEnergyWh = detailed.reduce((s, l) => s + l.energyWh, 0);

  return {
    lines: detailed,
    byClass,
    totalRunningWatts,
    grandTotalDesignWatts: detailed.reduce((s, l) => s + l.designWatts, 0),
    totalEnergyWh,
    designEnergyWh: totalEnergyWh * settings.energySafetyFactor,
    largestSurgeGroup,
    largestGroupSurgeWatts,
    surgeAllowanceWatts,
    largestSurgeLine,
  };
}

// ---------------------------------------------------------------------------
// Stage 1 — inverter
// ---------------------------------------------------------------------------

export interface InverterResult {
  continuousWatts: number;
  /** Card rule: continuous + biggest motor's extra surge draw. */
  surgeRequirementWatts: number;
  /** Course rule: the class-based grand total. */
  classDesignWatts: number;
  /** The branch that decided the rating. */
  governedBy: 'continuous' | 'surge' | 'class-total';
  requiredWatts: number;
  ratedWatts: number;
  systemVolts: SystemVolts;
  /** AC output phases, resolved from the setting. */
  acPhases: 1 | 3;
  /** True when the requirement exceeds the largest standard single unit. */
  exceedsStandardSizes: boolean;
}

/**
 * `arrayWatts` participates in the system-voltage choice because the bank
 * voltage has to suit BOTH ends: a modest peak load with high daily energy
 * gives a small inverter and a large array, and picking 12 V off the inverter
 * alone would then force an unbuildable charge-controller current. Take the
 * larger of the two demands.
 */
export function sizeInverter(audit: LoadAudit, settings: SizingSettings, arrayWatts = 0): InverterResult {
  const continuousWatts = (audit.totalRunningWatts * settings.futureBuffer) / settings.inverterEfficiency;
  const surgeRequirementWatts = continuousWatts + audit.surgeAllowanceWatts;
  const classDesignWatts = audit.grandTotalDesignWatts;

  type Branch = { key: InverterResult['governedBy']; value: number };
  const branches: Branch[] = [
    { key: 'continuous', value: audit.totalRunningWatts * settings.safetyFactor },
    { key: 'surge', value: surgeRequirementWatts },
  ];
  if (settings.inverterBasis === 'class-total') {
    branches.push({ key: 'class-total', value: classDesignWatts });
  }
  const winner = branches.reduce((a, b) => (b.value > a.value ? b : a));
  const ratedWatts = roundUpTo(winner.value, INVERTER_SIZES_W);

  const voltageDriver = Math.max(ratedWatts, arrayWatts);
  const autoVolts: SystemVolts =
    voltageDriver <= 1500 ? 12 : voltageDriver <= 3000 ? 24 : voltageDriver <= HIGH_VOLTAGE_ABOVE_W ? 48 : HV_BUS_VOLTS;
  const chosen = Number(settings.systemVoltage);
  const systemVolts: SystemVolts = ([12, 24, 48, HV_BUS_VOLTS] as number[]).includes(chosen)
    ? (chosen as SystemVolts)
    : autoVolts;
  const phaseSetting = Number(settings.acPhases);
  const acPhases: 1 | 3 = phaseSetting === 1 || phaseSetting === 3
    ? phaseSetting
    : ratedWatts > THREE_PHASE_ABOVE_W ? 3 : 1;

  return {
    continuousWatts,
    surgeRequirementWatts,
    classDesignWatts,
    governedBy: winner.key,
    requiredWatts: winner.value,
    ratedWatts,
    systemVolts,
    acPhases,
    exceedsStandardSizes: winner.value > INVERTER_SIZES_W[INVERTER_SIZES_W.length - 1] + 1e-9,
  };
}

// ---------------------------------------------------------------------------
// Stage 2 — battery bank
// ---------------------------------------------------------------------------

export interface BatteryResult {
  energyFromBatteryWh: number;
  bankNameplateWh: number;
  unitWh: number;
  unitCount: number;
  installedWh: number;
  /** Units in series to reach the system voltage, and parallel strings. */
  seriesCount: number;
  parallelStrings: number;
  /** Actual bus voltage: the system voltage, or the HV stack's series voltage. */
  busVolts: number;
}

export function sizeBattery(audit: LoadAudit, settings: SizingSettings, systemVolts: number): BatteryResult {
  // Sized on the buffered design energy, as the course does (108.6 kWh).
  const energyFromBatteryWh =
    audit.designEnergyWh * settings.nightFraction * settings.daysAutonomy * settings.lossFactor;
  const bankNameplateWh = energyFromBatteryWh / settings.depthOfDischarge;
  const unitWh = settings.batteryUnitVolts * settings.batteryUnitAh;
  const unitCount = Math.max(1, Math.ceil(bankNameplateWh / unitWh));

  let seriesCount: number;
  let parallelStrings: number;
  if (systemVolts === HV_BUS_VOLTS) {
    // HV stack: fewest parallel strings that keep each string inside the
    // inverter's battery window, then the fewest modules per string.
    const maxSeries = Math.max(1, Math.floor(HV_BUS_MAX_VOLTS / settings.batteryUnitVolts));
    const minSeries = Math.max(1, Math.ceil(HV_BUS_MIN_VOLTS / settings.batteryUnitVolts));
    parallelStrings = Math.max(1, Math.ceil(unitCount / maxSeries));
    seriesCount = Math.min(maxSeries, Math.max(minSeries, Math.ceil(unitCount / parallelStrings)));
  } else {
    seriesCount = Math.max(1, Math.round(systemVolts / settings.batteryUnitVolts));
    parallelStrings = Math.max(1, Math.ceil(unitCount / seriesCount));
  }

  return {
    energyFromBatteryWh,
    bankNameplateWh,
    unitWh,
    unitCount: seriesCount * parallelStrings,
    installedWh: seriesCount * parallelStrings * unitWh,
    seriesCount,
    parallelStrings,
    busVolts: seriesCount * settings.batteryUnitVolts,
  };
}

// ---------------------------------------------------------------------------
// Stage 3 — PV array
// ---------------------------------------------------------------------------

/**
 * An MPPT stops operating slightly below the voltage that destroys it. Victron
 * rates the 250/100 at 250 V absolute maximum and 245 V start-up/operating
 * maximum (and the 150 V models at 145 V), so strings stay under the lower one.
 */
export const PV_OPERATING_HEADROOM_VOLTS = 5;
/** Absorption voltage over nominal: 14.4 / 28.8 / 57.6 V on 12 / 24 / 48 V. */
export const CHARGE_VOLTS_RATIO = 1.2;
/** Victron: PV must exceed battery volts by 5 V to start, then by 1 V to run. */
export const MPPT_START_HEADROOM_VOLTS = 5;
export const MPPT_RUN_HEADROOM_VOLTS = 1;

const STC_TEMP_C = 25;

/** A panel voltage corrected from 25 °C to `tempC`; coefficient in % per °C. */
export function voltsAtTemp(stcVolts: number, coeffPercent: number, tempC: number): number {
  return stcVolts * (1 + (coeffPercent / 100) * (tempC - STC_TEMP_C));
}

/** The electrical window every string has to fit inside. */
export interface StringLimits {
  /** Controller's absolute maximum PV volts. */
  maxPvVolts: number;
  /** Volts a string must still make at Vmp on the hottest day. */
  minRunVolts: number;
  /** Open-circuit volts the controller needs before it starts. */
  minStartVolts: number;
  /** Charge amps one controller can deliver; one string must fit within it. */
  maxChargeAmps: number;
  /** PV short-circuit amps one controller accepts. */
  maxPvIsc: number;
}

export function stringLimits(settings: SizingSettings, systemVolts: SystemVolts): StringLimits {
  if (systemVolts === HV_BUS_VOLTS) {
    // An HV hybrid's MPPT has its own window, independent of battery volts,
    // and spreads strings over several built-in inputs.
    return {
      maxPvVolts: settings.hvControllerMaxPvVolts,
      minRunVolts: settings.hvControllerMinPvVolts,
      minStartVolts: settings.hvControllerMinPvVolts,
      maxChargeAmps: CONTROLLER_SIZES_A[CONTROLLER_SIZES_A.length - 1],
      maxPvIsc: Infinity,
    };
  }
  const chargeVolts = systemVolts * CHARGE_VOLTS_RATIO;
  return {
    maxPvVolts: settings.controllerMaxPvVolts,
    minRunVolts: chargeVolts + MPPT_RUN_HEADROOM_VOLTS,
    minStartVolts: chargeVolts + MPPT_START_HEADROOM_VOLTS,
    maxChargeAmps: settings.controllerMaxAmps,
    maxPvIsc: settings.controllerMaxPvIsc,
  };
}

/** Charge current from `watts` of panels, with the course's 1.25 margin. */
export function chargeAmps(watts: number, systemVolts: number): number {
  return (watts / systemVolts) * 1.25;
}

export interface ArrayResult {
  effectiveFoS: number;
  effectivePR: number;
  exactPanelCount: number;
  /** Fewest panels that meet the energy requirement, before stringing. */
  requiredPanelCount: number;
  /** Panels actually installed: always seriesPerString x parallelStrings. */
  panelCount: number;
  /** Rated watts of the INSTALLED panels. */
  arrayWatts: number;
  seriesPerString: number;
  parallelStrings: number;
  /** String Voc at 25 °C. */
  stringVoc: number;
  /** String Voc at the coldest module temperature — the one that matters. */
  stringVocCold: number;
  stringVocLimit: number;
  stringVocOk: boolean;
  /** String Vmp at the hottest module temperature. */
  stringVmpHot: number;
  /** Volts the string must hold at stringVmpHot to keep charging. */
  minChargeVolts: number;
  chargeVoltageOk: boolean;
}

/** Array method constants, and the panel count the energy demand calls for. */
export function requiredPanels(audit: LoadAudit, settings: SizingSettings) {
  // All three source methods are the same formula with different constants;
  // see discrepancy 1 in the plan.
  const effectiveFoS = settings.arrayPreset === 'leonics' ? 1.3 : settings.arrayFoS;
  const effectivePR = settings.arrayPreset === 'whatsapp' ? 1 : settings.performanceRatio;

  const denominator = effectivePR * settings.peakSunHours * settings.panelWatts;
  // Board: kWh of battery x DoD x FoS / (PR x PSH x W). kWh x DoD is the
  // buffered design energy, so it is used directly without the board's
  // intermediate rounding.
  const exactPanelCount = denominator > 0 ? (audit.designEnergyWh * effectiveFoS) / denominator : 0;
  return {
    effectiveFoS,
    effectivePR,
    exactPanelCount,
    requiredPanelCount: Math.max(1, Math.ceil(exactPanelCount)),
  };
}

/**
 * Choose the series-parallel arrangement:
 *
 *   1. reject string lengths outside the controller's voltage window — cold
 *      Voc above its operating maximum, or too little voltage to charge —
 *      and any string too powerful for one controller to carry, since a
 *      string cannot be shared between two;
 *   2. install the fewest panels that still meet the requirement;
 *   3. on a tie, use the fewest parallel strings.
 *
 * Temperature correction REPLACES the course card's flat 20% voltage margin.
 * Applying both would count the same cold-weather rise twice.
 *
 * Current limits are per controller, so for the array as a whole
 * `sizeController` meets them by sharing strings between units.
 */
export function sizeArray(audit: LoadAudit, settings: SizingSettings, limits: StringLimits, systemVolts: SystemVolts): ArrayResult {
  const required = requiredPanels(audit, settings);
  const { requiredPanelCount } = required;

  const vocCold = Math.max(
    settings.panelVoc,
    voltsAtTemp(settings.panelVoc, settings.panelVocTempCoeff, settings.minModuleTempC)
  );
  const vmpHot = Math.min(
    settings.panelVmp,
    voltsAtTemp(settings.panelVmp, settings.panelVmpTempCoeff, settings.maxModuleTempC)
  );
  const stringVocLimit = limits.maxPvVolts - PV_OPERATING_HEADROOM_VOLTS;

  const vocOk = (series: number) => series * vocCold <= stringVocLimit + 1e-9;
  const chargeOk = (series: number) =>
    series * vmpHot >= limits.minRunVolts - 1e-9 && series * settings.panelVoc >= limits.minStartVolts - 1e-9;

  const ampsOk = (series: number) =>
    chargeAmps(series * settings.panelWatts, systemVolts) <= limits.maxChargeAmps + 1e-9;

  const longest = Math.max(1, Math.floor(stringVocLimit / vocCold + 1e-9));
  // If nothing passes every check, fall back to the shortest string that can
  // charge the bank (least current per controller), or failing that the
  // longest that is safe on voltage. computeSizing warns in both cases.
  let seriesPerString = longest;
  for (let series = longest; series >= 1; series--) if (vocOk(series) && chargeOk(series)) seriesPerString = series;
  let parallelStrings = Math.ceil(requiredPanelCount / seriesPerString);
  let best = Infinity;
  for (let series = 1; series <= longest; series++) {
    if (!vocOk(series) || !chargeOk(series) || !ampsOk(series)) continue;
    const parallel = Math.ceil(requiredPanelCount / series);
    const installed = series * parallel;
    if (installed < best || (installed === best && parallel < parallelStrings)) {
      best = installed;
      seriesPerString = series;
      parallelStrings = parallel;
    }
  }

  const panelCount = seriesPerString * parallelStrings;
  return {
    ...required,
    panelCount,
    arrayWatts: panelCount * settings.panelWatts,
    seriesPerString,
    parallelStrings,
    stringVoc: seriesPerString * settings.panelVoc,
    stringVocCold: seriesPerString * vocCold,
    stringVocLimit,
    stringVocOk: vocOk(seriesPerString),
    stringVmpHot: seriesPerString * vmpHot,
    minChargeVolts: limits.minRunVolts,
    chargeVoltageOk: chargeOk(seriesPerString),
  };
}

// ---------------------------------------------------------------------------
// Stage 4 — charge controller
// ---------------------------------------------------------------------------

export interface ControllerResult {
  type: 'MPPT' | 'PWM';
  reason: string;
  exactAmps: number;
  /** Rating of ONE controller. */
  ratedAmps: number;
  /**
   * Controllers needed in parallel. A single unit tops out at the largest
   * standard size, so a big array splits across several rather than being
   * silently capped at a rating that cannot carry it.
   */
  unitCount: number;
  arrayIsc: number;
  /** Strings landing on each controller when the array is split. */
  stringsPerController: number;
}

/**
 * Strings are indivisible, so controllers are sized by how many WHOLE strings
 * each can carry — on charge current and on PV short-circuit current. Dividing
 * the array's total current evenly would undersize the controller that gets
 * the odd string.
 */
export function sizeController(
  array: ArrayResult,
  settings: SizingSettings,
  systemVolts: number,
  limits: Pick<StringLimits, 'maxChargeAmps' | 'maxPvIsc'>
): ControllerResult {
  const useMppt = array.arrayWatts > 1000 || systemVolts >= 48;
  const arrayIsc = array.parallelStrings * settings.panelIsc;

  const ampsPerString = useMppt
    ? chargeAmps(array.seriesPerString * settings.panelWatts, systemVolts)
    : settings.panelIsc * 1.25;
  const exactAmps = ampsPerString * array.parallelStrings;

  const wholeStrings = (limit: number, perString: number) => Math.max(1, Math.floor(limit / perString + 1e-9));
  const byOutput = wholeStrings(limits.maxChargeAmps, ampsPerString);
  const byPvIsc = wholeStrings(limits.maxPvIsc, settings.panelIsc);
  const unitCount = Math.ceil(array.parallelStrings / Math.min(byOutput, byPvIsc));
  const stringsPerController = Math.ceil(array.parallelStrings / unitCount);
  const ratedAmps = roundUpTo(ampsPerString * stringsPerController, CONTROLLER_SIZES_A);

  const base = useMppt
    ? `Array is ${array.arrayWatts >= 1000 ? 'over 1 kW' : `on a ${systemVolts} V bank`} — MPPT is 95-98% efficient against 70-75% for PWM.`
    : 'Small array on a low-voltage bank — PWM is adequate and cheaper.';
  const splitReason = byPvIsc < byOutput
    ? `${array.parallelStrings} parallel strings can deliver ${arrayIsc.toFixed(0)} A of short-circuit current, over the ${limits.maxPvIsc.toFixed(0)} A one controller accepts, so the array splits across ${unitCount} controllers.`
    : `${exactAmps.toFixed(0)} A is more than one ${limits.maxChargeAmps} A controller can carry, so the array splits across ${unitCount} controllers.`;

  return {
    stringsPerController,
    type: useMppt ? 'MPPT' : 'PWM',
    reason: unitCount > 1 ? `${base} ${splitReason}` : base,
    exactAmps,
    ratedAmps,
    unitCount,
    arrayIsc,
  };
}

// ---------------------------------------------------------------------------
// Stages 5 & 6 — cables and breakers
//
// These are computed together on purpose. Sizing them separately let the two
// disagree about how much current a circuit actually carries, which produced
// PV cables sized from P/Voc while their breakers were sized from Isc — the
// cable came out below the array's own short-circuit current. One design
// current per segment feeds both, and the cable is then grown until it can
// carry its breaker rather than the breaker being shrunk to fit the cable.
// ---------------------------------------------------------------------------

export interface CableSegment {
  name: string;
  amps: number;
  volts: number;
  lengthM: number;
  dropLimit: number;
  voltDropMm2: number;
  ampacityMm2: number;
  requiredMm2: number;
  governedBy: 'voltage drop' | 'ampacity' | 'breaker rating';
}

export interface BreakerSpec {
  name: string;
  exactAmps: number;
  ratedAmps: number;
  kind: 'DC' | 'AC';
  note: string;
  /** True when the requirement exceeds the largest standard single device. */
  exceedsStandardSizes: boolean;
}

/** Amps a given copper cross-section can carry. */
function ampacityAmps(mm2: number): number {
  const row = AMPACITY_TABLE.find((r) => r.mm2 === mm2);
  return row ? row.amps : 0;
}

interface CircuitInput {
  name: string;
  kind: 'DC' | 'AC';
  /** Continuous design current the cable must carry. */
  designAmps: number;
  /** Breaker requirement — usually the same, but 1.56x for a PV array. */
  breakerAmps: number;
  /** Volt-drop path length multiplier: 2 for a DC or single-phase loop, sqrt3 for balanced three-phase. */
  loopFactor: number;
  volts: number;
  lengthM: number;
  dropLimit: number;
  note: string;
}

export function sizeCircuits(
  array: ArrayResult,
  controller: ControllerResult,
  inverter: InverterResult,
  settings: SizingSettings,
  busVolts: number = inverter.systemVolts
): { cables: CableSegment[]; breakers: BreakerSpec[]; warnings: string[] } {
  const v = busVolts;
  const L = settings.runLengths;
  // Each controller only sees the strings wired to it, so the PV circuit is
  // sized per controller — not for the whole array's short-circuit current.
  const pvIsc = controller.stringsPerController * settings.panelIsc;
  const threePhase = inverter.acPhases === 3;
  // Per-phase current: P / V single-phase, P / (sqrt3 x V_LL) three-phase.
  const acAmps = threePhase
    ? inverter.ratedWatts / (Math.sqrt(3) * settings.acLineVolts)
    : inverter.ratedWatts / settings.acVolts;

  const circuits: CircuitInput[] = [
    {
      name: controller.unitCount > 1 ? 'PV array → controller (each)' : 'PV array → controller',
      kind: 'DC',
      // PV current is set by short-circuit current, NOT by P/V. Voc overstates
      // the operating voltage and so understates the current.
      designAmps: pvIsc * 1.25,
      breakerAmps: pvIsc * 1.56, // 1.25 irradiance x 1.25 safety
      loopFactor: 2,
      volts: Math.max(array.stringVoc, v),
      lengthM: L.pvToController,
      dropLimit: settings.dcDropLimit,
      note: `Breaker voltage rating must exceed the maximum string Voc — use a 500 V or 1000 V DC device, 2-pole or one per polarity.${controller.unitCount > 1 ? ` One per controller — ${controller.unitCount} needed, ${controller.stringsPerController} string${controller.stringsPerController > 1 ? 's' : ''} each.` : ''}`,
    },
    {
      name: 'Controller → battery (each)',
      kind: 'DC',
      designAmps: controller.ratedAmps * 1.25,
      breakerAmps: controller.ratedAmps * 1.25,
      loopFactor: 2,
      volts: v,
      lengthM: L.controllerToBattery,
      dropLimit: settings.dcDropLimit,
      note: `Protects the controller and its cable. One per controller${controller.unitCount > 1 ? ` — ${controller.unitCount} needed` : ''}.`,
    },
    {
      name: 'Battery → inverter',
      kind: 'DC',
      designAmps: (inverter.ratedWatts / (v * settings.inverterEfficiency)) * 1.25,
      breakerAmps: (inverter.ratedWatts / (v * settings.inverterEfficiency)) * 1.25,
      loopFactor: 2,
      volts: v,
      lengthM: L.batteryToInverter,
      dropLimit: settings.dcDropLimit,
      note: 'The largest breaker in the system. Use a DC-rated MCCB or Class T fuse — an AC breaker will arc and weld on DC.',
    },
    {
      name: threePhase ? 'Inverter → AC loads (per phase)' : 'Inverter → AC loads',
      kind: 'AC',
      designAmps: acAmps * 1.25,
      breakerAmps: acAmps * 1.25,
      // Balanced three-phase volt drop: sqrt3 x L x I x rho, against V_LL.
      loopFactor: threePhase ? Math.sqrt(3) : 2,
      volts: threePhase ? settings.acLineVolts : settings.acVolts,
      lengthM: L.inverterToLoads,
      dropLimit: settings.acDropLimit,
      note: threePhase
        ? `Three-phase ${settings.acLineVolts} V output — use a 4-pole MCB/MCCB, plus a 30 mA RCD/RCBO for shock protection.`
        : 'Standard AC MCB, plus a 30 mA RCD/RCBO for shock protection.',
    },
  ];

  const cables: CableSegment[] = [];
  const breakers: BreakerSpec[] = [];
  const warnings: string[] = [];
  const maxBreaker = BREAKER_SIZES_A[BREAKER_SIZES_A.length - 1];

  for (const c of circuits) {
    const voltDropMm2 = (c.loopFactor * c.lengthM * c.designAmps * COPPER_RESISTIVITY) / (c.volts * c.dropLimit);
    const ampacityMm2Value = ampacityMm2(c.designAmps);

    const breakerRated = roundUpTo(c.breakerAmps, BREAKER_SIZES_A);
    const exceedsStandardSizes = c.breakerAmps > maxBreaker + 1e-9;

    // The cable must satisfy voltage drop, its own ampacity, AND be able to
    // carry the breaker that protects it.
    let requiredMm2 = roundUpTo(Math.max(voltDropMm2, ampacityMm2Value), CABLE_SIZES_MM2);
    let governedBy: CableSegment['governedBy'] =
      voltDropMm2 > ampacityMm2Value ? 'voltage drop' : 'ampacity';
    while (ampacityAmps(requiredMm2) < breakerRated && requiredMm2 < CABLE_SIZES_MM2[CABLE_SIZES_MM2.length - 1]) {
      requiredMm2 = CABLE_SIZES_MM2[CABLE_SIZES_MM2.indexOf(requiredMm2) + 1];
      governedBy = 'breaker rating';
    }

    cables.push({
      name: c.name,
      amps: c.designAmps,
      volts: c.volts,
      lengthM: c.lengthM,
      dropLimit: c.dropLimit,
      voltDropMm2,
      ampacityMm2: ampacityMm2Value,
      requiredMm2,
      governedBy,
    });

    breakers.push({
      name: c.name,
      exactAmps: c.breakerAmps,
      ratedAmps: breakerRated,
      kind: c.kind,
      note: c.note,
      exceedsStandardSizes,
    });

    if (exceedsStandardSizes) {
      warnings.push(
        `${c.name} needs ${c.breakerAmps.toFixed(0)} A of protection, which is beyond the largest standard ${maxBreaker} A device. Split the circuit across parallel runs or raise the system voltage — do not fit a smaller breaker and hope.`
      );
    }
    const finalAmpacity = ampacityAmps(requiredMm2);
    if (finalAmpacity < c.designAmps || finalAmpacity < breakerRated) {
      const need = Math.max(c.designAmps, breakerRated);
      warnings.push(
        `${c.name} carries ${need.toFixed(0)} A, more than a single ${CABLE_SIZES_MM2[CABLE_SIZES_MM2.length - 1]} mm² conductor can take (${finalAmpacity} A). Use parallel conductors or raise the system voltage — do not fit this cable as a single run.`
      );
    }
  }

  return { cables, breakers, warnings };
}

// ---------------------------------------------------------------------------
// Stage 7 — surge protection
// ---------------------------------------------------------------------------

export interface SpdResult {
  dcVolts: number;
  acVolts: number;
  type: 'Type 2' | 'Type 1+2';
  kA: number;
  note: string;
}

export function sizeSpd(array: ArrayResult, settings: SizingSettings, acPhases: 1 | 3 = 1): SpdResult {
  const dcVolts = roundUpTo(array.stringVoc * 1.2, SPD_DC_VOLTS);
  return {
    dcVolts,
    // Card: 275 V for 230 V single phase, 385 V for three-phase.
    acVolts: acPhases === 3 ? 385 : 275,
    type: settings.highLightning ? 'Type 1+2' : 'Type 2',
    kA: settings.highLightning ? 60 : 40,
    note: settings.highLightning
      ? 'High-lightning site — Type 1+2 at 60 kA or more, one on the DC side in the PV combiner and one on the AC side.'
      : '40 kA minimum for Nigeria. Keep SPD leads under 50 cm and bond to an earth rod below 10 ohms.',
  };
}

// ---------------------------------------------------------------------------
// Orchestrator
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Input sanitisation
//
// Settings can arrive from a restored localStorage blob or a hand-typed field,
// so a zero or negative can reach the maths and turn the whole result into
// Infinity or NaN. Clamp to physically meaningful bounds and say what was
// changed rather than rendering "NaN" at the user.
// ---------------------------------------------------------------------------

function clamp(value: number, lo: number, hi: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(Math.max(value, lo), hi);
}

export function sanitizeSettings(input: SizingSettings): { settings: SizingSettings; warnings: string[] } {
  const warnings: string[] = [];
  const s: SizingSettings = { ...input };
  const fix = (key: keyof SizingSettings, lo: number, hi: number, label: string) => {
    const before = Number(s[key]);
    const after = clamp(before, lo, hi, lo);
    if (after !== before) {
      warnings.push(`${label} was ${Number.isFinite(before) ? before : 'not a number'}, which is outside the workable range — using ${after}.`);
      (s as unknown as Record<string, number>)[key as string] = after;
    }
  };

  fix('safetyFactor', 1, 5, 'Load safety factor');
  fix('energySafetyFactor', 1, 5, 'Energy safety factor');
  fix('acLineVolts', 100, 1000, 'Three-phase line voltage');
  fix('futureBuffer', 1, 5, 'Inverter future buffer');
  fix('inverterEfficiency', 0.5, 1, 'Inverter efficiency');
  fix('nightFraction', 0, 1, 'Fraction drawn from battery');
  fix('lossFactor', 1, 3, 'Storage loss factor');
  fix('daysAutonomy', 0.25, 30, 'Days of autonomy');
  fix('depthOfDischarge', 0.05, 1, 'Depth of discharge');
  fix('batteryUnitVolts', 2, 1000, 'Battery unit voltage');
  fix('batteryUnitAh', 1, 100000, 'Battery unit capacity');
  fix('arrayFoS', 1, 5, 'Array factor of safety');
  fix('performanceRatio', 0.05, 1.5, 'Performance ratio');
  fix('peakSunHours', 0.1, 24, 'Peak sun hours');
  fix('panelWatts', 1, 2000, 'Panel rating');
  fix('panelVoc', 1, 500, 'Panel Voc');
  fix('panelIsc', 0.1, 100, 'Panel Isc');
  fix('panelVmp', 0.5, 500, 'Panel Vmp');
  if (s.panelVmp >= s.panelVoc) {
    // Vmp is always below Voc; the usual cause is changing one and not the other.
    const typical = s.panelVoc * 0.84;
    warnings.push(`Panel Vmp was ${s.panelVmp} V, which is not below the panel's ${s.panelVoc} V Voc — using ${typical.toFixed(1)} V.`);
    s.panelVmp = typical;
  }
  fix('panelVocTempCoeff', -1, 0, 'Panel Voc temperature coefficient');
  fix('panelVmpTempCoeff', -1, 0, 'Panel Vmp temperature coefficient');
  fix('minModuleTempC', -60, 25, 'Minimum module temperature');
  fix('maxModuleTempC', 25, 100, 'Maximum module temperature');
  fix('controllerMaxPvVolts', 12, 2000, 'Controller max PV volts');
  fix('hvControllerMaxPvVolts', 12, 2000, 'HV controller max PV volts');
  fix('controllerMaxPvIsc', 1, 2000, 'Controller max PV short-circuit current');
  fix('controllerMaxAmps', 1, CONTROLLER_SIZES_A[CONTROLLER_SIZES_A.length - 1], 'Largest controller');
  fix('hvControllerMinPvVolts', 12, 2000, 'HV controller min PV volts');
  fix('dcDropLimit', 0.001, 0.2, 'DC volt-drop limit');
  fix('acDropLimit', 0.001, 0.2, 'AC volt-drop limit');
  fix('acVolts', 50, 1000, 'Mains voltage');

  return { settings: s, warnings };
}

export interface SizingResult {
  audit: LoadAudit;
  inverter: InverterResult;
  battery: BatteryResult;
  array: ArrayResult;
  controller: ControllerResult;
  cables: CableSegment[];
  breakers: BreakerSpec[];
  spd: SpdResult;
  warnings: string[];
}

export function computeSizing(lines: LoadLine[], rawSettings: SizingSettings): SizingResult {
  const { settings, warnings: settingWarnings } = sanitizeSettings(rawSettings);
  // Load lines come from user input too.
  const lines2 = lines.map((l) => ({
    ...l,
    watts: Number.isFinite(l.watts) ? Math.max(0, l.watts) : 0,
    qty: Number.isFinite(l.qty) ? Math.max(1, Math.round(l.qty)) : 1,
    hours: Number.isFinite(l.hours) ? Math.min(Math.max(0, l.hours), 24) : 0,
    surge: Number.isFinite(l.surge) ? Math.min(Math.max(1, l.surge), 20) : 1,
  }));
  const audit = auditLoads(lines2, settings);
  // The required panel count depends only on energy, and feeds the system
  // voltage decision inside sizeInverter. Stringing needs that voltage, so it
  // comes after.
  const requiredArrayWatts = requiredPanels(audit, settings).requiredPanelCount * settings.panelWatts;
  const inverter = sizeInverter(audit, settings, requiredArrayWatts);
  const hv = inverter.systemVolts === HV_BUS_VOLTS;
  const limits = stringLimits(settings, inverter.systemVolts);
  const array = sizeArray(audit, settings, limits, inverter.systemVolts);
  const battery = sizeBattery(audit, settings, inverter.systemVolts);
  const busVolts = battery.busVolts;
  const controller = sizeController(array, settings, busVolts, limits);
  const circuits = sizeCircuits(array, controller, inverter, settings, busVolts);
  const cables = circuits.cables;
  const breakers = circuits.breakers;
  const spd = sizeSpd(array, settings, inverter.acPhases);

  const warnings: string[] = [...settingWarnings, ...circuits.warnings];
  if (!array.stringVocOk) {
    warnings.push(
      `One panel's open-circuit voltage (${array.stringVocCold.toFixed(0)} V at ${settings.minModuleTempC} °C) exceeds the ${array.stringVocLimit.toFixed(0)} V operating limit of a ${limits.maxPvVolts} V controller. Choose a higher-voltage controller — exceeding max PV voltage destroys the controller instantly.`
    );
  } else if (!array.chargeVoltageOk) {
    warnings.push(
      `No string length works between this controller and battery: the longest safe string (${array.seriesPerString} in series) gives ${array.stringVmpHot.toFixed(0)} V on a hot day, and it needs at least ${array.minChargeVolts.toFixed(0)} V to charge. Choose a controller with a higher PV voltage limit.`
    );
  }
  if (!hv && controller.type === 'MPPT' && settings.panelIsc > settings.controllerMaxPvIsc) {
    warnings.push(
      `A single string's short-circuit current (${settings.panelIsc} A) exceeds the ${settings.controllerMaxPvIsc} A the controller accepts. Choose a controller with a higher PV current rating.`
    );
  }
  const ampsEach = (controller.exactAmps / array.parallelStrings) * controller.stringsPerController;
  if (ampsEach > limits.maxChargeAmps + 1e-9) {
    warnings.push(
      `One string delivers ${ampsEach.toFixed(0)} A of charge current, more than the ${limits.maxChargeAmps} A largest controller allowed. Raise the battery voltage or allow a larger controller.`
    );
  }
  if (settings.batteryChemistry === 'lead-acid' && settings.depthOfDischarge > 0.5) {
    warnings.push('Depth of discharge above 50% will shorten lead-acid battery life sharply.');
  }
  if (settings.batteryUnitVolts > inverter.systemVolts) {
    warnings.push(
      `Battery unit voltage (${settings.batteryUnitVolts} V) exceeds the ${inverter.systemVolts} V system voltage this load needs. Pick a lower-voltage battery unit or check the load list.`
    );
  }
  if (inverter.exceedsStandardSizes) {
    warnings.push(
      `The load needs ${(inverter.requiredWatts / 1000).toFixed(1)} kW of inverter, beyond the largest single ${(INVERTER_SIZES_W[INVERTER_SIZES_W.length - 1] / 1000).toFixed(0)} kW unit listed. Use parallel or three-phase inverters — the figure shown is the largest single unit, not enough on its own.`
    );
  }
  const batteryToInverterAmps = inverter.ratedWatts / (busVolts * settings.inverterEfficiency);
  if (batteryToInverterAmps > 250) {
    warnings.push(
      `Battery-to-inverter current is ${batteryToInverterAmps.toFixed(0)} A at ${busVolts.toFixed(0)} V, which needs very heavy cable and a large DC breaker. A higher-voltage battery bank would cut this current proportionally — worth pricing before committing to this layout.`
    );
  }
  if (audit.totalEnergyWh === 0) {
    warnings.push('No energy demand — add at least one load with running hours above zero.');
  }
  return { audit, inverter, battery, array, controller, cables, breakers, spd, warnings };
}

export { defaultSurge };
