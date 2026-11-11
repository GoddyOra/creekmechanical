// Slug -> geometry-function lookup, mirroring formulas.ts's `formulas[slug]`
// pattern from the calculator engine (Stage 3). Params are always a plain
// Record<string, number> read from the form; each generator's own
// `generate()` knows its own parameter shape.
import type { Geom3 } from '@jscad/modeling/src/geometries/types';
import { generate as generateGear } from './gear';
import { generate as generateSprocket } from './sprocket';
import { generate as generateFlange } from './flange';
import { generate as generateBracket } from './bracket';
import { generate as generateEnclosure } from './enclosure';
import { generate as generateFastener } from './fastener';

type GeneratorFn = (params: Record<string, number>) => Geom3;

// TS won't narrow a Record to a specific params interface, so the cast has to
// go via `unknown`; every params field is numeric, so the form record fits.
const asGeneratorFn = <P>(fn: (params: P) => Geom3) => fn as unknown as GeneratorFn;

export const generatorFns: Record<string, GeneratorFn> = {
  'spur-gear-generator': asGeneratorFn(generateGear),
  'sprocket-generator': asGeneratorFn(generateSprocket),
  'flange-generator': asGeneratorFn(generateFlange),
  'l-bracket-generator': asGeneratorFn(generateBracket),
  'enclosure-generator': asGeneratorFn(generateEnclosure),
  'fastener-generator': asGeneratorFn(generateFastener)
};
