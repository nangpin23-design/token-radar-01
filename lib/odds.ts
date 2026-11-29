// The token odds: the chance a pre-token protocol ever records one, read
// from the peers' own record. The model is deliberately small -- the age
// bucket a protocol sits in, with a separate rate for the protocols that
// carry no listing date at all. A fancier fit (a logistic model on age, TVL,
// growth and chain count) was tried and scored WORSE out of fold, so it stays
// out: the buckets are what the data supports, and the Brier score reported
// here is the out-of-fold one, not the in-sample one.
//
// The bucket edges are [60, 180, 365, 730, 1095, 1825] days: two months, six
// months, one year, two, three and five years. They were picked the same way
// a value term is picked -- by cross-fitted Brier score, five folds by slug
// order, against the previous edges and against a finer grid, smoothing, and
// a two-dimensional age-by-TVL grid, all of which scored worse. The no-date
// group is the surprise: protocols with no listing date on record hold a
// token far more often than the base rate, so they get their own rate instead
// of the base rate.

import type { Protocol } from './fit.ts';

/** The age cuts, in days, that split the dated protocols into seven buckets. */
const AGE_CUTS = [60, 180, 365, 730, 1095, 1825];

/** The bucket labels, in the order the buckets run. */
const BUCKET_LABELS = [
  'listed 0-60d',
  'listed 61-180d',
  'listed 181-365d',
  'listed 1-2y',
  'listed 2-3y',
  'listed 3-5y',
  'listed 5y+',
];

export interface AgeBucket {
  label: string;
  n: number;
  rate: number;
}

export interface OddsModel {
  variant: 'age';
  globalRate: number;
  baseBrier: number;
  modelBrier: number;
  ageBuckets: AgeBucket[];
  tvlBuckets: { label: string; n: number; rate: number }[];
  growthUpRate: number;
  growthDownRate: number;
  /** The odds for one protocol, by its bucket. */
  oddsOf: (p: Protocol) => number;
  /** The sentence the detail view shows for one protocol's odds. */
  basisOf: (p: Protocol) => string;
}

function hasToken(p: Protocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

/** The bucket a protocol sits in: 'nodate' when the snapshot carries no
 * listing date, otherwise the first cut its age is under. */
function bucketKey(p: Protocol): string {
  if (p.age_days === null) return 'nodate';
  for (let i = 0; i < AGE_CUTS.length; i++) if (p.age_days < AGE_CUTS[i]) return `age${i}`;
  return `age${AGE_CUTS.length}`;
}

function bucketLabel(key: string): string {
  if (key === 'nodate') return 'with no listing date';
  return BUCKET_LABELS[Number(key.slice(3))];
}

function bucketOrder(key: string): number {
  if (key === 'nodate') return AGE_CUTS.length + 1;
  return Number(key.slice(3));
}

/** Fit the bucket rates on one set of protocols: the share of each bucket
 * that holds a token. */
function ratesOn(protocols: Protocol[]): Map<string, { n: number; rate: number }> {
  const groups = new Map<string, { events: number; n: number }>();
  for (const p of protocols) {
    const key = bucketKey(p);
    if (!groups.has(key)) groups.set(key, { events: 0, n: 0 });
    const g = groups.get(key)!;
    g.n += 1;
    if (hasToken(p)) g.events += 1;
  }
  const out = new Map<string, { n: number; rate: number }>();
  for (const [key, g] of groups) out.set(key, { n: g.n, rate: g.events / g.n });
  return out;
}

/** The squared error of one prediction against the truth. */
function sqErr(pred: number, actual: number): number {
  const d = pred - actual;
  return d * d;
}

export function fitOdds(protocols: Protocol[]): OddsModel {
  const sorted = [...protocols].sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  const globalRate = sorted.filter(hasToken).length / sorted.length;

  // Five-fold out-of-fold Brier, folds dealt by slug order so the split is
  // fixed. The bucket rates for a fold come only from the other four folds,
  // and the base rate the same way, so neither number flatters itself.
  const folds: Protocol[][] = [[], [], [], [], []];
  sorted.forEach((p, i) => folds[i % 5].push(p));
  let modelSq = 0;
  let baseSq = 0;
  for (let f = 0; f < 5; f++) {
    const test = folds[f];
    const train = folds.filter((_, g) => g !== f).flat();
    const trainRates = ratesOn(train);
    const trainBase = train.filter(hasToken).length / train.length;
    for (const p of test) {
      const rate = trainRates.get(bucketKey(p))?.rate ?? trainBase;
      modelSq += sqErr(rate, hasToken(p) ? 1 : 0);
      baseSq += sqErr(trainBase, hasToken(p) ? 1 : 0);
    }
  }
  const modelBrier = modelSq / sorted.length;
  const baseBrier = baseSq / sorted.length;

  // The shipped rates, fitted on all 758 protocols.
  const fullRates = ratesOn(sorted);
  const ageBuckets: AgeBucket[] = [...fullRates.entries()]
    .map(([key, v]) => ({ label: bucketLabel(key), n: v.n, rate: v.rate, order: bucketOrder(key) }))
    .sort((a, b) => a.order - b.order)
    .map(({ label, n, rate }) => ({ label, n, rate }));

  const oddsOf = (p: Protocol): number => fullRates.get(bucketKey(p))?.rate ?? globalRate;
  const basisOf = (p: Protocol): string => {
    const key = bucketKey(p);
    const v = fullRates.get(key);
    if (!v) return `${Math.round(globalRate * 100)}% of protocols hold a token`;
    return `${Math.round(v.rate * 100)}% of the ${v.n} protocols ${bucketLabel(key)} hold a token`;
  };

  // Descriptive rates the page does not use for the odds themselves: the
  // token rate by TVL band, and by the direction of the 7-day move.
  const tvlBands: { label: string; test: (p: Protocol) => boolean }[] = [
    { label: 'under $10M', test: (p) => p.tvl_usd < 10_000_000 },
    { label: '$10M-$100M', test: (p) => p.tvl_usd >= 10_000_000 && p.tvl_usd < 100_000_000 },
    { label: '$100M-$1B', test: (p) => p.tvl_usd >= 100_000_000 && p.tvl_usd < 1_000_000_000 },
    { label: 'over $1B', test: (p) => p.tvl_usd >= 1_000_000_000 },
  ];
  const tvlBuckets = tvlBands.map((band) => {
    const members = sorted.filter(band.test);
    const events = members.filter(hasToken).length;
    return { label: band.label, n: members.length, rate: members.length ? events / members.length : globalRate };
  });
  const up = sorted.filter((p) => (p.change_7d ?? 0) >= 0);
  const down = sorted.filter((p) => (p.change_7d ?? 0) < 0);
  const growthUpRate = up.length ? up.filter(hasToken).length / up.length : globalRate;
  const growthDownRate = down.length ? down.filter(hasToken).length / down.length : globalRate;

  return {
    variant: 'age',
    globalRate,
    baseBrier,
    modelBrier,
    ageBuckets,
    tvlBuckets,
    growthUpRate,
    growthDownRate,
    oddsOf,
    basisOf,
  };
}
