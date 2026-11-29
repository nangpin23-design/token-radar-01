// Radar three: token odds from the peers' record.
//
// A pre-token protocol's odds of ever recording a token are read off the
// snapshot itself: among the protocols listed as long as it has, what share
// hold a token? That share rises with age, which is the record speaking, not
// a guess. A TVL adjustment and a growth adjustment are tested the same way
// and kept only when they improve the leave-one-out Brier score against the
// base rate. The Brier score is leave-one-out throughout: every protocol's
// odds are predicted from a table built without it, so the score is honest
// about new names.

/** One protocol, reduced to the figures the odds read. */
export interface OddsPoint {
  slug: string;
  ageDays: number | null;
  tvl: number;
  growth: number | null;
  hasToken: boolean;
}

/** The odds model the dashboard prints. */
export interface OddsModel {
  variant: 'age' | 'age-tvl' | 'age-tvl-growth' | 'base';
  globalRate: number;
  baseBrier: number;
  modelBrier: number;
  ageBuckets: { label: string; n: number; rate: number }[];
  tvlBuckets: { label: string; n: number; rate: number }[];
  growthUpRate: number;
  growthDownRate: number;
}

const PRIOR = 10;
const CLAMP_LOW = 0.02;
const CLAMP_HIGH = 0.98;

/** The TVL bucket a protocol falls in. */
function tvlBucket(tvl: number): number {
  if (tvl >= 1_000_000_000) return 0;
  if (tvl >= 100_000_000) return 1;
  if (tvl >= 10_000_000) return 2;
  return 3;
}

const TVL_LABELS = ['TVL $1B+', 'TVL $100M-$1B', 'TVL $10M-$100M', 'TVL under $10M'];

/** The age bucket a protocol falls in, for the table the dashboard shows. */
function ageBucket(age: number | null): number {
  if (age === null) return -1;
  if (age <= 180) return 0;
  if (age <= 365) return 1;
  if (age <= 730) return 2;
  if (age <= 1460) return 3;
  return 4;
}

const AGE_LABELS = ['listed 0-180d', 'listed 181-365d', 'listed 1-2y', 'listed 2-4y', 'listed 4y+'];

/** Counts a table is built from. */
interface Tables {
  n: number;
  tokens: number;
  global: number;
  ageN: number[];
  ageHits: number[];
  tvlN: number[];
  tvlTokens: number[];
  upN: number;
  upTokens: number;
  downN: number;
  downTokens: number;
}

function buildTables(points: OddsPoint[]): Tables {
  const t: Tables = {
    n: points.length,
    tokens: 0,
    global: 0,
    ageN: [0, 0, 0, 0, 0],
    ageHits: [0, 0, 0, 0, 0],
    tvlN: [0, 0, 0, 0],
    tvlTokens: [0, 0, 0, 0],
    upN: 0,
    upTokens: 0,
    downN: 0,
    downTokens: 0,
  };
  for (const p of points) {
    if (p.hasToken) t.tokens++;
    const ab = ageBucket(p.ageDays);
    if (ab >= 0) {
      t.ageN[ab] = t.ageN[ab]! + 1;
      if (p.hasToken) t.ageHits[ab] = t.ageHits[ab]! + 1;
    }
    const b = tvlBucket(p.tvl);
    t.tvlN[b] = t.tvlN[b]! + 1;
    if (p.hasToken) t.tvlTokens[b] = t.tvlTokens[b]! + 1;
    if (p.growth !== null) {
      if (p.growth >= 0) {
        t.upN++;
        if (p.hasToken) t.upTokens++;
      } else {
        t.downN++;
        if (p.hasToken) t.downTokens++;
      }
    }
  }
  t.global = t.n === 0 ? 0.5 : t.tokens / t.n;
  return t;
}

/** A rate with a prior pulling it toward the global rate. */
function smoothed(hits: number, n: number, global: number): number {
  return (hits + PRIOR * global) / (n + PRIOR);
}

/** The token rate among protocols listed as long as this one: the share of
 * its own age bucket that holds a token, pulled toward the global rate. */
function ageRate(t: Tables, age: number | null): number {
  if (age === null) return t.global;
  const b = ageBucket(age);
  if (b < 0) return t.global;
  const inB = t.ageN[b]!;
  const hits = t.ageHits[b]!;
  return smoothed(hits, inB, t.global);
}

/** The TVL adjustment: this bucket's rate over the global rate. */
function tvlFactor(t: Tables, tvl: number): number {
  const b = tvlBucket(tvl);
  const rate = smoothed(t.tvlTokens[b]!, t.tvlN[b]!, t.global);
  return t.global <= 0 ? 1 : rate / t.global;
}

/** The growth adjustment: this sign's rate over the global rate. */
function growthFactor(t: Tables, growth: number | null): number {
  if (growth === null) return 1;
  if (growth >= 0) {
    if (t.upN === 0) return 1;
    return smoothed(t.upTokens, t.upN, t.global) / t.global;
  }
  if (t.downN === 0) return 1;
  return smoothed(t.downTokens, t.downN, t.global) / t.global;
}

/** One protocol's odds under one variant, from one table. */
function oddsUnder(p: OddsPoint, t: Tables, variant: OddsModel['variant']): number {
  if (variant === 'base') return t.global;
  let odds = ageRate(t, p.ageDays);
  if (variant === 'age-tvl' || variant === 'age-tvl-growth') odds *= tvlFactor(t, p.tvl);
  if (variant === 'age-tvl-growth') odds *= growthFactor(t, p.growth);
  return Math.min(CLAMP_HIGH, Math.max(CLAMP_LOW, odds));
}

/** The leave-one-out Brier score of one variant. */
function looBrier(points: OddsPoint[], variant: OddsModel['variant']): number {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const rest = points.filter((_, j) => j !== i);
    const t = buildTables(rest);
    const p = oddsUnder(points[i]!, t, variant);
    const y = points[i]!.hasToken ? 1 : 0;
    sum += (p - y) * (p - y);
  }
  return sum / points.length;
}

/** The leave-one-out Brier score of the plain base rate. */
function looBaseBrier(points: OddsPoint[]): number {
  const tokens = points.filter((p) => p.hasToken).length;
  let sum = 0;
  for (const p of points) {
    const rest = p.hasToken ? tokens - 1 : tokens;
    const base = rest / (points.length - 1);
    const y = p.hasToken ? 1 : 0;
    sum += (base - y) * (base - y);
  }
  return sum / points.length;
}

/**
 * Fit the odds: test the age, age-plus-TVL and age-plus-TVL-plus-growth
 * variants by leave-one-out Brier, and keep the best only when it beats the
 * base rate. Returns the model the dashboard prints.
 */
export function fitOdds(points: OddsPoint[]): OddsModel {
  const t = buildTables(points);
  const baseBrier = looBaseBrier(points);
  const variants: OddsModel['variant'][] = ['age', 'age-tvl', 'age-tvl-growth'];
  let best: OddsModel['variant'] = 'base';
  let bestBrier = baseBrier;
  for (const v of variants) {
    const b = looBrier(points, v);
    if (b < bestBrier) {
      best = v;
      bestBrier = b;
    }
  }
  const ageBuckets = AGE_LABELS.map((label, i) => {
    const inB = points.filter((p) => ageBucket(p.ageDays) === i);
    const hits = inB.filter((p) => p.hasToken).length;
    return { label, n: inB.length, rate: inB.length === 0 ? 0 : hits / inB.length };
  });
  const tvlBuckets = TVL_LABELS.map((label, i) => {
    const inB = points.filter((p) => tvlBucket(p.tvl) === i);
    const hits = inB.filter((p) => p.hasToken).length;
    return { label, n: inB.length, rate: inB.length === 0 ? 0 : hits / inB.length };
  });
  const up = points.filter((p) => p.growth !== null && p.growth! >= 0);
  const down = points.filter((p) => p.growth !== null && p.growth! < 0);
  return {
    variant: best,
    globalRate: t.global,
    baseBrier,
    modelBrier: bestBrier,
    ageBuckets,
    tvlBuckets,
    growthUpRate: up.length === 0 ? 0 : up.filter((p) => p.hasToken).length / up.length,
    growthDownRate: down.length === 0 ? 0 : down.filter((p) => p.hasToken).length / down.length,
  };
}

/** One protocol's token odds under the fitted model. */
export function tokenOdds(p: OddsPoint, points: OddsPoint[], model: OddsModel): number {
  const t = buildTables(points);
  return oddsUnder(p, t, model.variant);
}
