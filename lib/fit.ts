// The fitted value model: a robust log-linear fit of a traded token's
// market-cap-to-TVL ratio, validated out of sample before anything is kept.
//
// The model predicts ln(mcap / TVL) from a protocol's own figures. The fit
// is a Huber M-estimator (delta 0.5 in log units) with the worst 10% of
// residuals trimmed away and the fit repeated: the ratio spans six orders of
// magnitude, and a plain fit lets a handful of extreme tokens bend the whole
// curve, while the median token is what a reader actually meets. Category
// enters as a second stage, each category's mean residual shrunk toward the
// curve by n / (n + 5), so a category with one traded name cannot drag the
// model after itself.
//
// Two token sets matter, and the page says so. The model LEARNS from the
// traded tokens listed at least a year: a ratio needs a full year to settle,
// and the seven listed under a year are the noisiest rows in the file. The
// held-out tests SCORE all 92 traded tokens, the seven young ones included,
// so the floor is a modelling choice, not a way to hide a hard row. A term
// enters only when it lowers the held-out MEAN miss in BOTH tests --
// leave-one-out over the 92 and walk-forward, earlier-listed tokens
// predicting later-listed ones -- and the table reports the median miss
// beside the mean, because the median is the number a typical token feels.
//
// Everything here is deterministic: no clock, no network, no unseeded
// randomness. The bootstrap draws use a seeded generator, so two runs of
// the entry write the same bytes.

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  age_days: number | null;
}

/** One feature of the log-ratio regression. The kept model uses size and the
 * size-by-chains interaction; the rest are candidates the term table tests. */
export type Feature =
  | 'size'
  | 'chains'
  | 'size_x_chains'
  | 'growth'
  | 'age'
  | 'era'
  | 'name_len';

const FEATURE_ORDER: Feature[] = ['size', 'chains', 'size_x_chains', 'growth', 'age', 'era', 'name_len'];

/** The TVL the size curve is centred on: $100M, so the intercept reads as
 * the log multiple of a $100M protocol. */
export const SIZE_REF = 100_000_000;
/** The fitted multiple is clamped to this band; no traded token sits near it. */
export const CLAMP_LOW = 0.005;
export const CLAMP_HIGH = 5;
/** The trimmed fit's Huber delta, in log units, and the share of the worst
 * residuals cut before each refit. */
export const TRIM_DELTA = 0.5;
export const TRIM_FRACTION = 0.1;
/** Category shrinkage: an offset is n / (n + k) of its category's mean residual. */
export const CATEGORY_SHRINK = 5;
/** A traded token must be listed at least this long before the fit learns
 * from it; younger ones are still scored by the held-out tests. */
export const FIT_MIN_AGE_DAYS = 365;

/** Whole days between the snapshot date and a listing date, or null. */
export function ageDays(listedAt: string | null, asOf: string): number | null {
  if (listedAt === null) return null;
  const ms = Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${listedAt}T00:00:00Z`);
  return Math.floor(ms / 86_400_000);
}

function ln(x: number): number {
  return Math.log(x);
}

/** The value of one feature for one protocol. Growth is clipped to [-50%, +100%]
 * so one wild week cannot dominate; age and era read from the listing date. */
export function featureValue(p: Protocol, f: Feature): number {
  const size = ln(p.tvl_usd / SIZE_REF);
  const chains = ln(Math.max(1, p.chains.length));
  switch (f) {
    case 'size':
      return size;
    case 'chains':
      return chains;
    case 'size_x_chains':
      return size * chains;
    case 'growth':
      return Math.max(-0.5, Math.min(1.0, (p.change_7d ?? 0) / 100));
    case 'age':
      return ln(Math.max(1, p.age_days ?? 365));
    case 'era':
      return p.listed_at === null ? 0 : Number(p.listed_at.slice(0, 4)) - 2021;
    case 'name_len':
      return p.name.length;
  }
}

/** A design row: intercept first, then the spec's features in canonical order. */
export function designRow(p: Protocol, spec: Feature[]): number[] {
  const row: number[] = [1];
  for (const f of FEATURE_ORDER) if (spec.includes(f)) row.push(featureValue(p, f));
  return row;
}

export function logRatio(p: Protocol): number {
  return ln((p.mcap_usd as number) / p.tvl_usd);
}

/** Solve a small dense linear system by Gaussian elimination with partial
 * pivoting. The systems here are at most 8 by 8 and well conditioned. */
export function solveLinear(aIn: number[][], bIn: number[]): number[] {
  const n = bIn.length;
  const a = aIn.map((row) => row.slice());
  const b = bIn.slice();
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r;
    if (Math.abs(a[pivot][col]) < 1e-12) throw new Error('singular system');
    if (pivot !== col) {
      const tmp = a[col];
      a[col] = a[pivot];
      a[pivot] = tmp;
      const tb = b[col];
      b[col] = b[pivot];
      b[pivot] = tb;
    }
    for (let r = col + 1; r < n; r++) {
      const factor = a[r][col] / a[col][col];
      for (let c = col; c < n; c++) a[r][c] -= factor * a[col][c];
      b[r] -= factor * b[col];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let sum = b[r];
    for (let c = r + 1; c < n; c++) sum -= a[r][c] * x[c];
    x[r] = sum / a[r][r];
  }
  return x;
}

/** Ordinary least squares through the normal equations. */
export function ols(design: number[][], y: number[]): number[] {
  const k = design[0].length;
  const ata: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const aty: number[] = new Array<number>(k).fill(0);
  for (let i = 0; i < design.length; i++) {
    const row = design[i];
    for (let a = 0; a < k; a++) {
      aty[a] += row[a] * y[i];
      for (let b = 0; b < k; b++) ata[a][b] += row[a] * row[b];
    }
  }
  return solveLinear(ata, aty);
}

/** Weighted least squares through the normal equations. */
function wols(design: number[][], y: number[], w: number[]): number[] {
  const k = design[0].length;
  const ata: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const aty: number[] = new Array<number>(k).fill(0);
  for (let i = 0; i < design.length; i++) {
    const row = design[i];
    const wi = w[i];
    for (let a = 0; a < k; a++) {
      aty[a] += wi * row[a] * y[i];
      for (let b = 0; b < k; b++) ata[a][b] += wi * row[a] * row[b];
    }
  }
  return solveLinear(ata, aty);
}

/** The fitted value of a design row under coefficients beta. */
function predictRow(row: number[], beta: number[]): number {
  let pred = 0;
  for (let j = 0; j < row.length; j++) pred += row[j] * beta[j];
  return pred;
}

/** Huber's M-estimator by iteratively reweighted least squares. A token whose
 * log ratio is off by more than delta gets weight delta / |residual|, so the
 * curve follows the bulk of the traded tokens instead of the extremes. */
export function huberFit(design: number[][], y: number[], delta: number): number[] {
  let beta = ols(design, y);
  for (let iter = 0; iter < 30; iter++) {
    const w = design.map((row, i) => {
      const r = Math.abs(y[i] - predictRow(row, beta));
      return r <= delta ? 1 : delta / r;
    });
    const next = wols(design, y, w);
    let shift = 0;
    for (let j = 0; j < beta.length; j++) shift = Math.max(shift, Math.abs(next[j] - beta[j]));
    beta = next;
    if (shift < 1e-10) break;
  }
  return beta;
}

/** The trimmed Huber fit: a Huber fit, then the worst residuals are cut and
 * the fit is repeated on what remains. The cut is by |residual|, ties broken
 * by row order, so the result is deterministic. Trimming is what keeps the
 * walk-forward mean honest: a few extreme tokens no longer pull the curve
 * toward the past. */
export function trimmedHuberFit(design: number[][], y: number[], delta = TRIM_DELTA, trim = TRIM_FRACTION): number[] {
  let beta = huberFit(design, y, delta);
  for (let round = 0; round < 5; round++) {
    const order = design
      .map((row, i) => ({ i, r: Math.abs(y[i] - predictRow(row, beta)) }))
      .sort((a, b) => a.r - b.r || a.i - b.i)
      .map((o) => o.i);
    const keepCount = Math.max(design[0].length + 1, Math.floor(design.length * (1 - trim)));
    const kept = order.slice(0, keepCount);
    const next = huberFit(
      kept.map((i) => design[i]),
      kept.map((i) => y[i]),
      delta,
    );
    let shift = 0;
    for (let j = 0; j < beta.length; j++) shift = Math.max(shift, Math.abs(next[j] - beta[j]));
    beta = next;
    if (shift < 1e-10) break;
  }
  return beta;
}

/** A fitted model: the trimmed-Huber coefficients plus the shrunk category offsets. */
export interface FittedModel {
  beta: number[];
  spec: Feature[];
  offsets: Map<string, number>;
  catK: number | null;
}

export function fitModel(tokens: Protocol[], spec: Feature[], catK: number | null): FittedModel {
  const design = tokens.map((p) => designRow(p, spec));
  const y = tokens.map(logRatio);
  const beta = trimmedHuberFit(design, y);
  const offsets = new Map<string, number>();
  if (catK !== null) {
    const byCat = new Map<string, number[]>();
    tokens.forEach((p, i) => {
      const cat = p.category ?? 'Other';
      if (!byCat.has(cat)) byCat.set(cat, []);
      byCat.get(cat)!.push(y[i] - predictRow(design[i], beta));
    });
    for (const [cat, residuals] of byCat) {
      const n = residuals.length;
      const mean = residuals.reduce((s, r) => s + r, 0) / n;
      offsets.set(cat, (n / (n + catK)) * mean);
    }
  }
  return { beta, spec, offsets, catK };
}

/** The model's log-ratio prediction for one protocol, category offset included. */
export function predictLogRatio(p: Protocol, model: FittedModel): number {
  const row = designRow(p, model.spec);
  return predictRow(row, model.beta) + (model.offsets.get(p.category ?? 'Other') ?? 0);
}

/** The fitted multiple, clamped to the band the gate holds the entry to. */
export function fittedMultiple(p: Protocol, model: FittedModel): number {
  const raw = Math.exp(predictLogRatio(p, model));
  return Math.max(CLAMP_LOW, Math.min(CLAMP_HIGH, raw));
}

function meanAbs(errs: number[]): number {
  return Math.exp(errs.reduce((s, e) => s + Math.abs(e), 0) / errs.length);
}

function medianAbs(errs: number[]): number {
  const sorted = errs.map((e) => Math.abs(e)).sort((a, b) => a - b);
  const mid = (sorted.length - 1) / 2;
  const lo = Math.floor(mid);
  const hi = Math.ceil(mid);
  return Math.exp((sorted[lo] + sorted[hi]) / 2);
}

export interface Miss {
  mean: number;
  median: number;
}

function missOf(errs: number[]): Miss {
  return { mean: meanAbs(errs), median: medianAbs(errs) };
}

/** Leave-one-out miss over the scored tokens, each fitted on the learning
 * tokens minus itself. The scored set may be wider than the learning set:
 * the young tokens are scored here though the fit never learns from them. */
export function looMiss(
  scored: Protocol[],
  learned: Protocol[],
  spec: Feature[],
  catK: number | null,
): Miss {
  const errs: number[] = [];
  for (const p of scored) {
    const rest = learned.filter((q) => q !== p);
    const model = fitModel(rest, spec, catK);
    errs.push(predictLogRatio(p, model) - logRatio(p));
  }
  return missOf(errs);
}

/** Walk-forward miss: the earlier-listed half predicts the later-listed half. */
export function wfMiss(train: Protocol[], test: Protocol[], spec: Feature[], catK: number | null): Miss {
  const model = fitModel(train, spec, catK);
  return missOf(test.map((p) => predictLogRatio(p, model) - logRatio(p)));
}

/** The flat baseline: the median multiple of the others (leave-one-out) or of
 * the training half (walk-forward). */
export function flatMiss(tokens: Protocol[], train: Protocol[], test: Protocol[]): { loo: Miss; wf: Miss } {
  const ratios = tokens.map((p) => (p.mcap_usd as number) / p.tvl_usd);
  const looErrs = ratios.map((r, i) => {
    const others = ratios.filter((_, j) => j !== i).sort((a, b) => a - b);
    const mid = (others.length - 1) / 2;
    const med = (others[Math.floor(mid)] + others[Math.ceil(mid)]) / 2;
    return Math.log(med / r);
  });
  const trainRatios = train.map((p) => (p.mcap_usd as number) / p.tvl_usd).sort((a, b) => a - b);
  const mid = (trainRatios.length - 1) / 2;
  const trainMed = (trainRatios[Math.floor(mid)] + trainRatios[Math.ceil(mid)]) / 2;
  const wfErrs = test.map((p) => Math.log(trainMed / ((p.mcap_usd as number) / p.tvl_usd)));
  return { loo: missOf(looErrs), wf: missOf(wfErrs) };
}

/** One row of the term-selection table: the held-out miss before and after
 * adding the term to the model the earlier terms built, mean and median. */
export interface TermRow {
  label: string;
  looWithout: number;
  looWith: number;
  wfWithout: number;
  wfWith: number;
  looMedianWithout: number;
  looMedianWith: number;
  wfMedianWithout: number;
  wfMedianWith: number;
  status: 'kept' | 'tested-not-kept' | 'must-not-help';
}

interface TermSpec {
  key: string;
  label: string;
  feature: Feature | null;
  catK: number | null;
  placebo: boolean;
}

const TERM_SPECS: TermSpec[] = [
  { key: 'size', label: 'size curve, in TVL', feature: 'size', catK: null, placebo: false },
  { key: 'chains', label: 'chain count, in', feature: 'chains', catK: null, placebo: false },
  { key: 'size_x_chains', label: 'size by chain count', feature: 'size_x_chains', catK: null, placebo: false },
  { key: 'category', label: 'category effect, shrunk', feature: null, catK: CATEGORY_SHRINK, placebo: false },
  { key: 'growth', label: '7-day TVL growth', feature: 'growth', catK: null, placebo: false },
  { key: 'age', label: 'age, years listed', feature: 'age', catK: null, placebo: false },
  { key: 'era', label: 'listing year', feature: 'era', catK: null, placebo: false },
  { key: 'name_len', label: 'name length (placebo)', feature: 'name_len', catK: null, placebo: true },
];

/** The term table, in the order the terms are tried. A term is kept only when
 * it lowers the mean miss in both held-out tests. The tests are fixed: the
 * leave-one-out scores every traded token of the scored set, and the
 * walk-forward scores the later-listed half. Returns the rows and the keys
 * of the terms that survived. */
export function termTable(
  scored: Protocol[],
  learned: Protocol[],
  train: Protocol[],
  test: Protocol[],
): { rows: TermRow[]; keptKeys: string[] } {
  const flat = flatMiss(scored, train, test);
  let spec: Feature[] = [];
  let catK: number | null = null;
  let before = { loo: flat.loo.mean, wf: flat.wf.mean };
  let beforeMed = { loo: flat.loo.median, wf: flat.wf.median };
  const rows: TermRow[] = [];
  const keptKeys: string[] = [];
  for (const term of TERM_SPECS) {
    const nextSpec = term.feature !== null ? [...spec, term.feature] : spec;
    const nextCat = term.catK !== null ? term.catK : catK;
    const afterLoo = looMiss(scored, learned, nextSpec, nextCat);
    const afterWf = wfMiss(train, test, nextSpec, nextCat);
    const keep = afterLoo.mean < before.loo && afterWf.mean < before.wf;
    rows.push({
      label: term.label,
      looWithout: before.loo,
      looWith: afterLoo.mean,
      wfWithout: before.wf,
      wfWith: afterWf.mean,
      looMedianWithout: beforeMed.loo,
      looMedianWith: afterLoo.median,
      wfMedianWithout: beforeMed.wf,
      wfMedianWith: afterWf.median,
      status: keep ? 'kept' : term.placebo ? 'must-not-help' : 'tested-not-kept',
    });
    if (keep) {
      spec = nextSpec;
      catK = nextCat;
      keptKeys.push(term.key);
      before = { loo: afterLoo.mean, wf: afterWf.mean };
      beforeMed = { loo: afterLoo.median, wf: afterWf.median };
    }
  }
  return { rows, keptKeys };
}

/** The leave-one-out residuals of a fit: each token's prediction error when
 * it is held out. This pool is the honest spread the ranges draw from --
 * wider than the in-sample residuals, because a held-out token is genuinely
 * unknown to the fit that predicts it. */
export function looResiduals(tokens: Protocol[], spec: Feature[], catK: number | null): number[] {
  const out: number[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const rest = tokens.filter((_, j) => j !== i);
    const model = fitModel(rest, spec, catK);
    out.push(predictLogRatio(tokens[i], model) - logRatio(tokens[i]));
  }
  return out;
}

/** How much bigger later tokens' errors run than held-out errors, measured
 * inside the training half alone: the earlier half of it fits, the later
 * half is scored, and the ratio of the two median absolute errors is the
 * factor the printed ranges are widened by. Nothing here ever sees the
 * walk-forward test set, so the factor is a calibration, not a peek. */
export function driftRatio(train: Protocol[], spec: Feature[], catK: number | null): number {
  const ordered = [...train].sort((a, b) =>
    (a.listed_at as string) < (b.listed_at as string) ? -1 : 1,
  );
  const half = Math.floor(ordered.length / 2);
  const innerTrain = ordered.slice(0, half);
  const innerTest = ordered.slice(half);
  const model = fitModel(innerTrain, spec, catK);
  const wfErrs = innerTest.map((p) => Math.abs(predictLogRatio(p, model) - logRatio(p))).sort((a, b) => a - b);
  const looErrs = looResiduals(innerTrain, spec, catK)
    .map((e) => Math.abs(e))
    .sort((a, b) => a - b);
  const medianOf = (sorted: number[]): number => {
    const mid = (sorted.length - 1) / 2;
    return (sorted[Math.floor(mid)] + sorted[Math.ceil(mid)]) / 2;
  };
  const looMed = medianOf(looErrs);
  if (looMed <= 0) return 1;
  return medianOf(wfErrs) / looMed;
}

/** A small seeded generator (mulberry32), so the bootstrap writes the same
 * bytes on every run. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A quantile of a sorted sample, linear interpolation between neighbours. */
export function quantile(sorted: number[], q: number): number {
  const pos = q * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/** The printed value ranges for one row: 200 draws from the fitted model plus
 * one drift-widened leave-one-out residual each. The draws are on the launch
 * value, then weighted by the row's token odds, so the quantiles are the
 * quantiles of the implied value. */
export function valueRanges(
  p: Protocol,
  model: FittedModel,
  tokenOdds: number,
  looPool: number[],
  rounds: number,
  rand: () => number,
): { p25: number; p75: number; p10: number; p90: number } {
  const mu = predictLogRatio(p, model);
  const draws: number[] = [];
  for (let i = 0; i < rounds; i++) {
    const resid = looPool[Math.floor(rand() * looPool.length)];
    const multiple = Math.max(CLAMP_LOW, Math.min(CLAMP_HIGH, Math.exp(mu + resid)));
    draws.push(p.tvl_usd * multiple * tokenOdds);
  }
  draws.sort((a, b) => a - b);
  return {
    p25: Math.round(quantile(draws, 0.25)),
    p75: Math.round(quantile(draws, 0.75)),
    p10: Math.round(quantile(draws, 0.1)),
    p90: Math.round(quantile(draws, 0.9)),
  };
}

/** The rank range of every board row across bootstrap refits: each refit
 * resamples the traded tokens, refits the model, draws one drift-widened
 * leave-one-out residual per row, and ranks the rows by their drawn implied
 * value. A row's rank range is the lowest and highest rank it takes across
 * the refits. */
export function bootstrapRankRanges(
  fitTokens: Protocol[],
  rows: { slug: string; tvl_usd: number; chains: string[]; category: string | null; token_odds: number }[],
  spec: Feature[],
  catK: number | null,
  looPool: number[],
  rounds: number,
  rand: () => number,
): Map<string, { low: number; high: number }> {
  const low = new Map<string, number>();
  const high = new Map<string, number>();
  for (const r of rows) {
    low.set(r.slug, Number.POSITIVE_INFINITY);
    high.set(r.slug, 0);
  }
  const n = fitTokens.length;
  for (let round = 0; round < rounds; round++) {
    const sample: Protocol[] = [];
    for (let i = 0; i < n; i++) sample.push(fitTokens[Math.floor(rand() * n)]);
    const model = fitModel(sample, spec, catK);
    const scored = rows.map((r) => {
      const fake: Protocol = {
        slug: r.slug,
        name: '',
        category: r.category,
        chains: r.chains,
        tvl_usd: r.tvl_usd,
        change_7d: null,
        mcap_usd: null,
        listed_at: null,
        gecko_id: null,
        symbol: null,
        age_days: null,
      };
      const resid = looPool[Math.floor(rand() * looPool.length)];
      const multiple = Math.max(CLAMP_LOW, Math.min(CLAMP_HIGH, Math.exp(predictLogRatio(fake, model) + resid)));
      return { slug: r.slug, implied: r.tvl_usd * multiple * r.token_odds };
    });
    scored.sort((a, b) => b.implied - a.implied || (a.slug < b.slug ? -1 : 1));
    scored.forEach((s, i) => {
      const rank = i + 1;
      if (rank < (low.get(s.slug) as number)) low.set(s.slug, rank);
      if (rank > (high.get(s.slug) as number)) high.set(s.slug, rank);
    });
  }
  const out = new Map<string, { low: number; high: number }>();
  for (const r of rows) out.set(r.slug, { low: low.get(r.slug) as number, high: high.get(r.slug) as number });
  return out;
}
