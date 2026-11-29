// Radar three: the fitted launch-multiple model, validated held out.
//
// The target is the market-cap-to-TVL ratio of the protocols whose token
// already trades. The model is log-linear in the snapshot's own figures: an
// intercept, a size curve in log TVL, shrunk category effects, and any further
// term only when it earns its place. A term is kept only when adding it lowers
// the held-out miss in BOTH tests: leave-one-out (every traded token predicted
// from all the others) and walk-forward (earlier-listed tokens predict
// later-listed ones). The flat median multiple is the baseline both tests are
// measured against. Miss is the typical multiple by which a prediction is off:
// the geometric mean of max(predicted / actual, actual / predicted) on market
// cap, so a miss of 2.53 means the prediction is typically two and a half
// times the real cap or a two-and-a-halfth of it.
//
// Everything here is deterministic: no clock, no random number without a
// fixed seed. The bootstrap refits use a seeded generator, so two runs of the
// entry write the same bytes.

/** One traded protocol, reduced to the figures the fit reads. */
export interface TradedPoint {
  slug: string;
  name: string;
  category: string;
  tvl: number;
  ratio: number;
  logRatio: number;
  logTvl: number;
  growth: number;
  ageDays: number | null;
  chains: number;
  listedAt: string | null;
  nameLen: number;
}

/** A candidate term of the value model. */
export type TermId = 'size' | 'category' | 'growth' | 'age' | 'chains' | 'nameLength';

/** One term's held-out record: the miss with and without it, in both tests. */
export interface TermResult {
  id: TermId;
  label: string;
  looWithout: number;
  looWith: number;
  wfWithout: number;
  wfWith: number;
  status: 'kept' | 'tested-not-kept' | 'must-not-help';
}

/** The fitted model: the coefficients a reader needs to check a prediction. */
export interface FittedModel {
  intercept: number;
  sizeSlope: number;
  growthCoef: number;
  ageCoef: number;
  chainsCoef: number;
  nameCoef: number;
  medianAgeLn: number;
  categoryEffects: Map<string, number>;
  keptTerms: TermId[];
  clampLow: number;
  clampHigh: number;
  shrinkK: number;
}

/** The whole validation record the dashboard prints. */
export interface Validation {
  nTraded: number;
  nWalkForward: number;
  wfTrain: number;
  wfTest: number;
  baselineLoo: number;
  baselineWf: number;
  fittedLoo: number;
  fittedWf: number;
  terms: TermResult[];
  keptTerms: TermId[];
}

const SHRINK_K = 16;
const CLAMP_LOW = 0.005;
const CLAMP_HIGH = 5;

/** The terms in the order they are tested, with the label the dashboard shows. */
export const TERM_ORDER: { id: TermId; label: string }[] = [
  { id: 'size', label: 'size curve, in TVL' },
  { id: 'category', label: 'category effect, ridge 16' },
  { id: 'growth', label: '7-day TVL growth' },
  { id: 'age', label: 'age, years listed' },
  { id: 'chains', label: 'chain count, in' },
  { id: 'nameLength', label: 'name length (placebo)' },
];

/** A seeded generator: the same seed always yields the same stream. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The middle value of a sorted list. */
function medianOf(sorted: number[]): number {
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** The geometric mean of a list of misses (each at least 1). */
function geoMean(misses: number[]): number {
  return Math.exp(misses.reduce((s, m) => s + Math.log(m), 0) / misses.length);
}

/** One row's continuous features: the intercept first, then one slot per kept
 * term, in test order. The ids name the slot each coefficient belongs to. */
function features(p: TradedPoint, terms: TermId[], medianAgeLn: number): { ids: string[]; xs: number[] } {
  const ids: string[] = ['intercept'];
  const xs: number[] = [1];
  if (terms.includes('size')) {
    ids.push('size');
    xs.push(p.logTvl);
  }
  if (terms.includes('growth')) {
    ids.push('growth');
    xs.push(p.growth / 100);
  }
  if (terms.includes('age')) {
    ids.push('age');
    xs.push(p.ageDays === null ? medianAgeLn : Math.log(p.ageDays + 1));
  }
  if (terms.includes('chains')) {
    ids.push('chains');
    xs.push(Math.log(p.chains));
  }
  if (terms.includes('nameLength')) {
    ids.push('nameLength');
    xs.push(p.nameLen / 10);
  }
  return { ids, xs };
}

/** Solve a small dense linear system by Gaussian elimination with pivoting. */
function solve(a: number[][], b: number[]): number[] {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(m[r]![col]!) > Math.abs(m[piv]![col]!)) piv = r;
    const tmp = m[col]!;
    m[col] = m[piv]!;
    m[piv] = tmp;
    const div = m[col]![col]!;
    if (Math.abs(div) < 1e-12) continue;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = m[r]![col]! / div;
      for (let c = col; c <= n; c++) m[r]![c] = m[r]![c]! - f * m[col]![c]!;
    }
  }
  return m.map((row, i) => row[n]! / (Math.abs(row[i]!) < 1e-12 ? 1 : row[i]!));
}

/** Ordinary least squares of logRatio on the chosen terms, over the given points. */
function ols(points: TradedPoint[], terms: TermId[], medianAgeLn: number): { ids: string[]; beta: number[] } {
  const { ids } = features(points[0]!, terms, medianAgeLn);
  const k = ids.length;
  const ata: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const atb: number[] = new Array<number>(k).fill(0);
  for (const p of points) {
    const { xs } = features(p, terms, medianAgeLn);
    for (let i = 0; i < k; i++) {
      atb[i] = atb[i]! + xs[i]! * p.logRatio;
      for (let j = 0; j < k; j++) ata[i]![j] = ata[i]![j]! + xs[i]! * xs[j]!;
    }
  }
  for (let i = 0; i < k; i++) ata[i]![i] = ata[i]![i]! + 1e-9;
  return { ids, beta: solve(ata, atb) };
}

/** A fitted model from continuous terms plus shrunk category effects. */
function fitContinuous(points: TradedPoint[], terms: TermId[], medianAgeLn: number): FittedModel {
  const { ids, beta } = ols(points, terms, medianAgeLn);
  const coef = (id: string): number => {
    const i = ids.indexOf(id);
    return i >= 0 ? beta[i]! : 0;
  };
  const byCat = new Map<string, { sum: number; n: number }>();
  for (const p of points) {
    const { xs } = features(p, terms, medianAgeLn);
    const pred = xs.reduce((s, x, i) => s + x * beta[i]!, 0);
    const resid = p.logRatio - pred;
    const cur = byCat.get(p.category) ?? { sum: 0, n: 0 };
    cur.sum += resid;
    cur.n += 1;
    byCat.set(p.category, cur);
  }
  const effects = new Map<string, number>();
  if (terms.includes('category')) {
    for (const [cat, v] of byCat) effects.set(cat, v.sum / (v.n + SHRINK_K));
  }
  return {
    intercept: beta[0]!,
    sizeSlope: coef('size'),
    growthCoef: coef('growth'),
    ageCoef: coef('age'),
    chainsCoef: coef('chains'),
    nameCoef: coef('nameLength'),
    medianAgeLn,
    categoryEffects: effects,
    keptTerms: [...terms],
    clampLow: CLAMP_LOW,
    clampHigh: CLAMP_HIGH,
    shrinkK: SHRINK_K,
  };
}

/** A protocol's log ratio under a fitted model. */
export function predictLogRatio(model: FittedModel, f: { logTvl: number; growth: number; ageDays: number | null; chains: number; category: string; nameLen: number }): number {
  let v = model.intercept + model.sizeSlope * f.logTvl;
  if (model.keptTerms.includes('growth')) v += model.growthCoef * (f.growth / 100);
  if (model.keptTerms.includes('age')) v += model.ageCoef * (f.ageDays === null ? model.medianAgeLn : Math.log(f.ageDays + 1));
  if (model.keptTerms.includes('chains')) v += model.chainsCoef * Math.log(Math.max(1, f.chains));
  if (model.keptTerms.includes('nameLength')) v += model.nameCoef * (f.nameLen / 10);
  if (model.keptTerms.includes('category')) v += model.categoryEffects.get(f.category) ?? 0;
  return v;
}

/** A protocol's launch multiple under a fitted model, held inside the clamp. */
export function predictMultiple(model: FittedModel, f: { logTvl: number; growth: number; ageDays: number | null; chains: number; category: string; nameLen: number }): number {
  return Math.min(model.clampHigh, Math.max(model.clampLow, Math.exp(predictLogRatio(model, f))));
}

/** The miss of a prediction against an actual market cap, as a multiple. */
function missOf(predLogRatio: number, actualLogRatio: number): number {
  return Math.exp(Math.abs(predLogRatio - actualLogRatio));
}

/** The flat baseline's miss: the median ratio of the training points. */
function flatMiss(train: TradedPoint[], test: TradedPoint[]): number {
  const ratios = train.map((p) => p.logRatio).sort((a, b) => a - b);
  const med = medianOf(ratios);
  return geoMean(test.map((p) => missOf(med, p.logRatio)));
}

/** Leave-one-out miss of a term set: every point predicted from all the others. */
function looMiss(points: TradedPoint[], terms: TermId[], medianAgeLn: number): number {
  const misses: number[] = [];
  for (let i = 0; i < points.length; i++) {
    const train = points.filter((_, j) => j !== i);
    const model = fitContinuous(train, terms, medianAgeLn);
    const p = points[i]!;
    misses.push(missOf(predictLogRatio(model, p), p.logRatio));
  }
  return geoMean(misses);
}

/** The flat baseline's leave-one-out miss. */
function looFlatMiss(points: TradedPoint[]): number {
  const misses: number[] = [];
  for (let i = 0; i < points.length; i++) {
    const train = points.filter((_, j) => j !== i);
    misses.push(flatMiss(train, [points[i]!]));
  }
  return geoMean(misses);
}

/** Walk-forward miss: earlier-listed tokens predict later-listed ones. */
function wfMiss(points: TradedPoint[], terms: TermId[], medianAgeLn: number): { train: number; test: number; miss: number; flat: number } {
  const dated = points.filter((p) => p.listedAt !== null).sort((a, b) => (a.listedAt! < b.listedAt! ? -1 : a.listedAt! > b.listedAt! ? 1 : a.slug < b.slug ? -1 : 1));
  const half = Math.floor(dated.length / 2);
  const train = dated.slice(0, half);
  const test = dated.slice(half);
  const model = fitContinuous(train, terms, medianAgeLn);
  const miss = geoMean(test.map((p) => missOf(predictLogRatio(model, p), p.logRatio)));
  return { train: train.length, test: test.length, miss, flat: flatMiss(train, test) };
}

/** The median log age of the traded points, for protocols with no listed date. */
function medianAgeLnOf(points: TradedPoint[]): number {
  const ages = points.filter((p) => p.ageDays !== null).map((p) => Math.log(p.ageDays! + 1)).sort((a, b) => a - b);
  return ages.length === 0 ? Math.log(365) : medianOf(ages);
}

/**
 * Fit the value model with forward selection: a term is kept only when it
 * lowers the held-out miss in both the leave-one-out and the walk-forward
 * test. Returns the fitted model and the full validation record.
 */
export function fitValidated(points: TradedPoint[]): { model: FittedModel; validation: Validation } {
  const medianAgeLn = medianAgeLnOf(points);
  const kept: TermId[] = [];
  const terms: TermResult[] = [];
  const baseLoo = looFlatMiss(points);
  const baseWf = wfMiss(points, [], medianAgeLn);
  let curLoo = baseLoo;
  let curWf = baseWf.flat;
  for (const { id, label } of TERM_ORDER) {
    const trial = [...kept, id];
    const looWith = looMiss(points, trial, medianAgeLn);
    const wfWith = wfMiss(points, trial, medianAgeLn).miss;
    const lowersBoth = looWith < curLoo && wfWith < curWf;
    const raisesBoth = looWith > curLoo && wfWith > curWf;
    const status = lowersBoth ? 'kept' : raisesBoth ? 'must-not-help' : 'tested-not-kept';
    terms.push({ id, label, looWithout: curLoo, looWith, wfWithout: curWf, wfWith, status });
    if (lowersBoth) {
      kept.push(id);
      curLoo = looWith;
      curWf = wfWith;
    }
  }
  const model = fitContinuous(points, kept, medianAgeLn);
  return {
    model,
    validation: {
      nTraded: points.length,
      nWalkForward: baseWf.train + baseWf.test,
      wfTrain: baseWf.train,
      wfTest: baseWf.test,
      baselineLoo: baseLoo,
      baselineWf: baseWf.flat,
      fittedLoo: curLoo,
      fittedWf: curWf,
      terms,
      keptTerms: kept,
    },
  };
}

/** Refit the same term set on a resampled traded set: one bootstrap round.
 * Returns the refit and its residuals, so a prediction interval can carry
 * both the fit's uncertainty and the noise a real cap carries around it. */
export function refitBootstrap(points: TradedPoint[], keptTerms: TermId[], medianAgeLn: number, rand: () => number): { model: FittedModel; residuals: number[] } {
  const resampled: TradedPoint[] = [];
  for (let i = 0; i < points.length; i++) resampled.push(points[Math.floor(rand() * points.length)]!);
  const model = fitContinuous(resampled, keptTerms, medianAgeLn);
  const residuals = resampled.map((p) => p.logRatio - predictLogRatio(model, p));
  return { model, residuals };
}

/**
 * Range honesty, out of sample: fit on the earlier-listed half, bootstrap
 * refits of that half, and check how often the later-listed tokens' real caps
 * fall inside the printed P25-P75 and P10-P90 ranges. The ranges are
 * prediction intervals: each refit's prediction plus one of its own
 * residuals, so they carry the noise a real cap carries, not just the fit's.
 */
export function rangeHonesty(points: TradedPoint[], keptTerms: TermId[], rounds: number, seed: number): { n: number; inP25P75: number; inP10P90: number } {
  const medianAgeLn = medianAgeLnOf(points);
  const dated = points.filter((p) => p.listedAt !== null).sort((a, b) => (a.listedAt! < b.listedAt! ? -1 : a.listedAt! > b.listedAt! ? 1 : a.slug < b.slug ? -1 : 1));
  const half = Math.floor(dated.length / 2);
  const train = dated.slice(0, half);
  const test = dated.slice(half);
  const rand = mulberry32(seed);
  const fits: { model: FittedModel; residuals: number[] }[] = [];
  for (let i = 0; i < rounds; i++) fits.push(refitBootstrap(train, keptTerms, medianAgeLn, rand));
  let in2575 = 0;
  let in1090 = 0;
  for (const p of test) {
    const caps = fits.map((f) => {
      const r = f.residuals[Math.floor(rand() * f.residuals.length)]!;
      return p.tvl * Math.exp(predictLogRatio(f.model, p) + r);
    }).sort((a, b) => a - b);
    const actual = p.tvl * p.ratio;
    if (actual >= quantile(caps, 0.25) && actual <= quantile(caps, 0.75)) in2575++;
    if (actual >= quantile(caps, 0.1) && actual <= quantile(caps, 0.9)) in1090++;
  }
  return { n: test.length, inP25P75: in2575 / test.length, inP10P90: in1090 / test.length };
}

/** A quantile of a sorted list, by linear position. */
export function quantile(sorted: number[], q: number): number {
  const pos = q * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo]!;
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}
