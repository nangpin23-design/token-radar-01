// The radar itself: read the sealed snapshot, score every rankable pre-token
// protocol, and hand back the board (board.json) and the dashboard's dataset
// (data.js). The entrypoint in main.ts does the file writing; this file does
// the thinking.
//
// The pipeline, in order: classify every protocol into exactly one ledger
// group; fit the value model on the traded tokens and validate it out of
// sample; fit the token odds on the peers' record; score the board; measure
// whether the printed ranges are honest on the later-listed tokens; and
// attach the integrity strip (a checksum over the board) so the page can
// prove the data it was handed is the data the model wrote.
//
// Two token sets matter, and the page says so. The model LEARNS from the
// traded tokens listed at least a year (85 of them): a market-cap-to-TVL
// ratio needs a full year to settle, and the seven listed under a year are
// the noisiest rows in the file. The held-out tests SCORE all 92 traded
// tokens, the seven young ones included, so the floor is a modelling choice,
// not a way to hide a hard row.

import {
  ageDays,
  bootstrapRankRanges,
  CATEGORY_SHRINK,
  CLAMP_HIGH,
  CLAMP_LOW,
  designRow,
  driftRatio,
  featureValue,
  fittedMultiple,
  FIT_MIN_AGE_DAYS,
  fitModel,
  flatMiss,
  looMiss,
  looResiduals,
  predictLogRatio,
  quantile,
  seededRandom,
  termTable,
  TRIM_DELTA,
  TRIM_FRACTION,
  valueRanges,
  wfMiss,
  type Feature,
  type FittedModel,
  type Protocol,
} from './fit.ts';
import { fitOdds, type OddsModel } from './odds.ts';
import { DEFAULT_SCENARIO, farmSteps, feeHoursFor, verdictFor, type Scenario } from './verdict.ts';

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export const MODEL_VERSION = 'radar-5';
/** Bootstrap refits behind the rank ranges, and draws behind the value ranges. */
const BOOTSTRAP_ROUNDS = 200;
/** Priced comps the live tab shows: the largest live tokens that are not an exchange. */
const LIVE_SHOWN = 24;
/** The traded tokens the held-out tests score: live, listed, at least 180 days. */
const SCORE_MIN_AGE_DAYS = 180;

/** A name ending in a release is a pool of another protocol, not a launch. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_NAMES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const BRIDGE_CATS = new Set(['Bridge', 'Canonical Bridge']);
const STAKING_CATS = new Set(['Liquid Staking', 'Liquid Restaking', 'Restaked BTC']);
const EXCLUDED_CATS = new Set([...BRIDGE_CATS, ...STAKING_CATS, 'CEX']);
/** Categories the walk-forward test sets aside: a token whose own launch is
 * not a protocol launch cannot stand in for one. */
const WF_EXCLUDED_CATS = new Set(['Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

function hasToken(p: Protocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

function isLive(p: Protocol): boolean {
  return p.mcap_usd !== null && p.mcap_usd > 0;
}

/** Whether the board may rank a protocol: it records no token, is not a
 * bridged, staked or exchange product, and its name is not a version of
 * another protocol's name. */
function isBoardEligible(p: Protocol): boolean {
  if (hasToken(p)) return false;
  if (EXCLUDED_CATS.has(p.category ?? 'Other')) return false;
  if (VERSIONED.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_NAMES.some((name) => p.name.startsWith(name))) return false;
  return true;
}

/** Parse and validate the sealed snapshot. The ten fields per protocol are
 * the whole input; a missing or mistyped field is a failure, not a guess. */
export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as {
    as_of: unknown;
    source: unknown;
    floor_usd: unknown;
    protocols: unknown;
    watchlist: unknown;
  };
  if (typeof raw.as_of !== 'string' || typeof raw.source !== 'string') throw new Error('snapshot: as_of and source must be strings');
  if (typeof raw.floor_usd !== 'number' || !Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot: floor_usd, protocols and watchlist have the wrong shape');
  }
  const protocols: Protocol[] = (raw.protocols as Record<string, unknown>[]).map((row) => {
    if (typeof row.slug !== 'string' || typeof row.name !== 'string') throw new Error('snapshot: a protocol lacks a slug or a name');
    if (!Array.isArray(row.chains) || typeof row.tvl_usd !== 'number') throw new Error('snapshot: a protocol lacks chains or TVL');
    const p: Protocol = {
      slug: row.slug,
      name: row.name,
      category: typeof row.category === 'string' ? row.category : null,
      chains: row.chains as string[],
      tvl_usd: row.tvl_usd,
      change_7d: typeof row.change_7d === 'number' ? row.change_7d : null,
      mcap_usd: typeof row.mcap_usd === 'number' ? row.mcap_usd : null,
      listed_at: typeof row.listed_at === 'string' ? row.listed_at : null,
      gecko_id: typeof row.gecko_id === 'string' ? row.gecko_id : null,
      symbol: typeof row.symbol === 'string' ? row.symbol : null,
      age_days: null,
    };
    p.age_days = ageDays(p.listed_at, raw.as_of);
    return p;
  });
  return {
    as_of: raw.as_of,
    source: raw.source,
    floor_usd: raw.floor_usd,
    protocols,
    watchlist: raw.watchlist as string[],
  };
}

/** One row of the board as board.json carries it. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  gecko_id: string | null;
  symbol: string | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  model: {
    fitted_multiple: number;
    value_if_launches_usd: number;
    token_odds: number;
    odds_basis: string;
    range_p25_usd: number;
    range_p75_usd: number;
    range_p10_usd: number;
    range_p90_usd: number;
    rank_low: number;
    rank_high: number;
    intercept: number;
    size_term: number;
    size_chains_term: number;
    category_effect: number;
    growth_term: number;
    age_term: number;
    chains_term: number;
    age_days: number | null;
  };
  farm_steps: string[];
  fees_usd: number;
  hands_on_hours: number;
  modelled_drop_usd: number;
  net_per_hour_usd: number;
  net_usd: number;
  tbill_usd: number;
  token_status: string;
  verdict: string;
}

/** One row of the dashboard's dataset. The page recomputes the verdict from
 * the fee and hour components, so a changed scenario needs no new run. */
export interface DataRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  value_if_launches_usd: number;
  fitted_multiple: number;
  token_odds: number;
  odds_basis: string;
  range_p25_usd: number;
  range_p75_usd: number;
  range_p10_usd: number;
  range_p90_usd: number;
  rank_low: number;
  rank_high: number;
  intercept: number;
  size_term: number;
  size_chains_term: number;
  category_effect: number;
  growth_term: number;
  age_term: number;
  chains_term: number;
  verdict: string;
  modelled_drop_usd: number;
  fees_usd: number;
  hands_on_hours: number;
  net_usd: number;
  net_per_hour_usd: number;
  fee_fixed_usd: number;
  fee_weekly_usd: number;
  hours_fixed: number;
  hours_weekly: number;
  hours_monthly: number;
  on_watchlist: boolean;
}

export interface Radar {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  bootstrapRounds: number;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  total_protocols: number;
  total_implied_usd: number;
  checksum: string;
  scenario: Scenario;
  fitted: {
    intercept: number;
    sizeSlope: number;
    sizeChainsCoef: number;
    growthCoef: number;
    ageCoef: number;
    chainsCoef: number;
    nameCoef: number;
    keptTerms: string[];
    categoryEffects: { category: string; effect: number; samples: number }[];
    clampLow: number;
    clampHigh: number;
    fitMinAgeDays: number;
    trimDelta: number;
    trimFraction: number;
  };
  validation: {
    nTraded: number;
    looEvalN: number;
    nWalkForward: number;
    wfTrain: number;
    wfTest: number;
    baselineLoo: number;
    baselineWf: number;
    baselineLooMedian: number;
    baselineWfMedian: number;
    fittedLoo: number;
    fittedWf: number;
    fittedLooMedian: number;
    fittedWfMedian: number;
    rangeDrift: number;
    terms: { label: string; looWithout: number; looWith: number; wfWithout: number; wfWith: number; status: string }[];
    keptTerms: string[];
  };
  odds: {
    variant: string;
    globalRate: number;
    baseBrier: number;
    modelBrier: number;
    ageBuckets: { label: string; n: number; rate: number }[];
    tvlBuckets: { label: string; n: number; rate: number }[];
    growthUpRate: number;
    growthDownRate: number;
  };
  honesty: { n: number; inP25P75: number; inP10P90: number };
  ledger: { group: string; count: number; note: string }[];
  rows: DataRow[];
  live: { slug: string; name: string; category: string | null; chains: string[]; tvl_usd: number; change_7d: number | null; mcap_usd: number; mcap_tvl: number }[];
}

/** FNV-1a, 32-bit, over the UTF-8 bytes: the same checksum the dashboard
 * recomputes, so the strip can check the board it was handed. */
function fnv1a(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return ('0000000' + h.toString(16)).slice(-8);
}

/** The factor breakdown of one row's fitted multiple, so the detail view can
 * show how the model reached its number. Terms the model does not use read 0. */
function factorTerms(p: Protocol, model: FittedModel): {
  intercept: number;
  sizeTerm: number;
  sizeChainsTerm: number;
  categoryEffect: number;
  growthTerm: number;
  ageTerm: number;
  chainsTerm: number;
} {
  const size = featureValue(p, 'size');
  const chains = featureValue(p, 'chains');
  const coef = (f: Feature): number => {
    const at = model.spec.indexOf(f);
    return at < 0 ? 0 : model.beta[at + 1];
  };
  return {
    intercept: model.beta[0],
    sizeTerm: coef('size') * size,
    sizeChainsTerm: coef('size_x_chains') * size * chains,
    categoryEffect: model.offsets.get(p.category ?? 'Other') ?? 0,
    growthTerm: coef('growth') * featureValue(p, 'growth'),
    ageTerm: coef('age') * featureValue(p, 'age'),
    chainsTerm: coef('chains') * chains,
  };
}

function coefficientOf(model: FittedModel, feature: Feature): number {
  const at = model.spec.indexOf(feature);
  return at < 0 ? 0 : model.beta[at + 1];
}

/** Whether the printed ranges are honest: fit on the earlier-listed half,
 * draw the later-listed tokens' launch values from that fit plus its own
 * leave-one-out residuals, widened by the drift factor, and count how many
 * real caps land inside. */
function honestyCheck(
  train: Protocol[],
  test: Protocol[],
  spec: Feature[],
  catK: number | null,
  drift: number,
): { n: number; inP25P75: number; inP10P90: number } {
  const model = fitModel(train, spec, catK);
  const pool = looResiduals(train, spec, catK).map((r) => r * drift);
  const rand = seededRandom(20261131);
  let in25 = 0;
  let in90 = 0;
  for (const p of test) {
    const mu = predictLogRatio(p, model);
    const draws: number[] = [];
    for (let i = 0; i < BOOTSTRAP_ROUNDS; i++) {
      const resid = pool[Math.floor(rand() * pool.length)];
      const multiple = Math.max(CLAMP_LOW, Math.min(CLAMP_HIGH, Math.exp(mu + resid)));
      draws.push(p.tvl_usd * multiple);
    }
    draws.sort((a, b) => a - b);
    const actual = p.mcap_usd as number;
    if (actual >= quantile(draws, 0.25) && actual <= quantile(draws, 0.75)) in25++;
    if (actual >= quantile(draws, 0.1) && actual <= quantile(draws, 0.9)) in90++;
  }
  return { n: test.length, inP25P75: in25 / test.length, inP10P90: in90 / test.length };
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const watchlist = new Set(snapshot.watchlist);
  const protocols = snapshot.protocols;

  // The tokens the value model LEARNS from: a market cap, a listing date,
  // and at least a year listed, so the ratio has had time to settle.
  const fitTokens = protocols.filter(
    (p) => isLive(p) && p.listed_at !== null && (p.age_days as number) >= FIT_MIN_AGE_DAYS,
  );
  // The tokens the held-out tests SCORE: the same, but at least 180 days, so
  // the seven listed under a year are scored though the fit never learns
  // from them.
  const scoredTokens = protocols.filter(
    (p) => isLive(p) && p.listed_at !== null && (p.age_days as number) >= SCORE_MIN_AGE_DAYS,
  );
  // The walk-forward split: the earlier-listed half predicts the later half,
  // setting aside the categories whose launch is not a protocol launch.
  const wfPool = scoredTokens
    .filter((p) => !WF_EXCLUDED_CATS.has(p.category ?? 'Other'))
    .sort((a, b) => (a.listed_at as string) < (b.listed_at as string) ? -1 : 1);
  const wfTrain = wfPool.slice(0, Math.floor(wfPool.length / 2));
  const wfTest = wfPool.slice(Math.floor(wfPool.length / 2));

  // The term table decides the model, on the fixed held-out sets: size, the
  // size-by-chains interaction and the shrunk category effect survive both
  // tests; the chain count alone, growth, age, the listing year and the
  // placebo do not.
  const { rows: termRows, keptKeys } = termTable(scoredTokens, fitTokens, wfTrain, wfTest);
  const keptSpec: Feature[] = [];
  if (keptKeys.includes('size')) keptSpec.push('size');
  if (keptKeys.includes('chains')) keptSpec.push('chains');
  if (keptKeys.includes('size_x_chains')) keptSpec.push('size_x_chains');
  if (keptKeys.includes('growth')) keptSpec.push('growth');
  if (keptKeys.includes('age')) keptSpec.push('age');
  if (keptKeys.includes('era')) keptSpec.push('era');
  if (keptKeys.includes('name_len')) keptSpec.push('name_len');
  const keptCatK = keptKeys.includes('category') ? CATEGORY_SHRINK : null;

  const model = fitModel(fitTokens, keptSpec, keptCatK);
  const flat = flatMiss(scoredTokens, wfTrain, wfTest);
  const fittedLoo = looMiss(scoredTokens, fitTokens, keptSpec, keptCatK);
  const fittedWf = wfMiss(wfTrain, wfTest, keptSpec, keptCatK);
  // How much wider the printed ranges run than the leave-one-out spread:
  // the factor by which later-listed tokens' errors exceeded held-out errors
  // inside the training half alone, so the calibration never peeks at the
  // walk-forward test set.
  const drift = driftRatio(wfTrain, keptSpec, keptCatK);
  const looPool = looResiduals(fitTokens, keptSpec, keptCatK);
  const drawPool = looPool.map((r) => r * drift);
  const honesty = honestyCheck(wfTrain, wfTest, keptSpec, keptCatK, drift);
  const odds: OddsModel = fitOdds(protocols);

  // The category effects the fit keeps, with the traded names behind each.
  const catCounts = new Map<string, number>();
  for (const p of fitTokens) {
    const cat = p.category ?? 'Other';
    catCounts.set(cat, (catCounts.get(cat) ?? 0) + 1);
  }
  const categoryEffects = [...model.offsets.entries()]
    .map(([category, effect]) => ({ category, effect, samples: catCounts.get(category) ?? 0 }))
    .sort((a, b) => (a.category < b.category ? -1 : 1));

  // Score the board: every protocol the board may rank, by implied value.
  const eligible = protocols.filter(isBoardEligible);
  const scored = eligible.map((p) => {
    const multiple = fittedMultiple(p, model);
    const valueIfLaunches = Math.round(p.tvl_usd * multiple);
    const tokenOdds = odds.oddsOf(p);
    const implied = Math.round(valueIfLaunches * tokenOdds);
    const factors = factorTerms(p, model);
    const fees = feeHoursFor(p);
    const verdict = verdictFor(implied, p.tvl_usd, fees, DEFAULT_SCENARIO);
    return { p, multiple, valueIfLaunches, tokenOdds, implied, factors, fees, verdict };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : 1));

  // The printed ranges: the fitted model plus one drift-widened leave-one-out
  // residual per draw. The rank ranges: 200 bootstrap refits, each ranking
  // the board by its drawn implied value.
  const rangeRand = seededRandom(20261129);
  const ranges = new Map<string, { p25: number; p75: number; p10: number; p90: number }>();
  for (const s of scored) {
    ranges.set(s.p.slug, valueRanges(s.p, model, s.tokenOdds, drawPool, BOOTSTRAP_ROUNDS, rangeRand));
  }
  const rankRand = seededRandom(20261130);
  const rankRanges = bootstrapRankRanges(
    fitTokens,
    scored.map((s) => ({ slug: s.p.slug, tvl_usd: s.p.tvl_usd, chains: s.p.chains, category: s.p.category, token_odds: s.tokenOdds })),
    keptSpec,
    keptCatK,
    drawPool,
    BOOTSTRAP_ROUNDS,
    rankRand,
  );

  const board: BoardRow[] = [];
  const rows: DataRow[] = [];
  scored.forEach((s, i) => {
    const rank = i + 1;
    const range = ranges.get(s.p.slug) as { p25: number; p75: number; p10: number; p90: number };
    const rankRange = rankRanges.get(s.p.slug) as { low: number; high: number };
    const modelBlock = {
      fitted_multiple: s.multiple,
      value_if_launches_usd: s.valueIfLaunches,
      token_odds: s.tokenOdds,
      odds_basis: odds.basisOf(s.p),
      range_p25_usd: range.p25,
      range_p75_usd: range.p75,
      range_p10_usd: range.p10,
      range_p90_usd: range.p90,
      rank_low: rankRange.low,
      rank_high: rankRange.high,
      intercept: s.factors.intercept,
      size_term: s.factors.sizeTerm,
      size_chains_term: s.factors.sizeChainsTerm,
      category_effect: s.factors.categoryEffect,
      growth_term: s.factors.growthTerm,
      age_term: s.factors.ageTerm,
      chains_term: s.factors.chainsTerm,
      age_days: s.p.age_days,
    };
    board.push({
      rank,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      mcap_usd: s.p.mcap_usd,
      gecko_id: s.p.gecko_id,
      symbol: s.p.symbol,
      listed_at: s.p.listed_at,
      age_days: s.p.age_days,
      implied_value_usd: s.implied,
      model: modelBlock,
      farm_steps: farmSteps(s.p),
      fees_usd: s.verdict.fees,
      hands_on_hours: s.verdict.hours,
      modelled_drop_usd: s.verdict.drop,
      net_per_hour_usd: s.verdict.netPerHour,
      net_usd: s.verdict.net,
      tbill_usd: s.verdict.tbill,
      token_status: 'pre-token',
      verdict: s.verdict.verdict,
    });
    rows.push({
      rank,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      mcap_usd: s.p.mcap_usd,
      listed_at: s.p.listed_at,
      age_days: s.p.age_days,
      implied_value_usd: s.implied,
      value_if_launches_usd: s.valueIfLaunches,
      fitted_multiple: s.multiple,
      token_odds: s.tokenOdds,
      odds_basis: odds.basisOf(s.p),
      range_p25_usd: range.p25,
      range_p75_usd: range.p75,
      range_p10_usd: range.p10,
      range_p90_usd: range.p90,
      rank_low: rankRange.low,
      rank_high: rankRange.high,
      intercept: s.factors.intercept,
      size_term: s.factors.sizeTerm,
      size_chains_term: s.factors.sizeChainsTerm,
      category_effect: s.factors.categoryEffect,
      growth_term: s.factors.growthTerm,
      age_term: s.factors.ageTerm,
      chains_term: s.factors.chainsTerm,
      verdict: s.verdict.verdict,
      modelled_drop_usd: s.verdict.drop,
      fees_usd: s.verdict.fees,
      hands_on_hours: s.verdict.hours,
      net_usd: s.verdict.net,
      net_per_hour_usd: s.verdict.netPerHour,
      fee_fixed_usd: s.fees.feeFixed,
      fee_weekly_usd: s.fees.feeWeekly,
      hours_fixed: s.fees.hoursFixed,
      hours_weekly: s.fees.hoursWeekly,
      hours_monthly: s.fees.hoursMonthly,
      on_watchlist: watchlist.has(s.p.slug),
    });
  });

  // The priced comps the live tab shows: the largest live tokens that are
  // not an exchange, by market cap.
  const live = protocols
    .filter((p) => isLive(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd as number) - (a.mcap_usd as number) || (a.slug < b.slug ? -1 : 1))
    .slice(0, LIVE_SHOWN)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      mcap_usd: p.mcap_usd as number,
      mcap_tvl: Math.round(((p.mcap_usd as number) / p.tvl_usd) * 10000) / 10000,
    }));

  // The ledger: every protocol in exactly one group.
  const counts = {
    ranked: board.length,
    live: 0,
    recorded: 0,
    bridge: 0,
    liquid: 0,
    exchange: 0,
    versioned: 0,
    other: 0,
  };
  for (const p of protocols) {
    if (isLive(p)) counts.live++;
    else if (hasToken(p)) counts.recorded++;
    else if (BRIDGE_CATS.has(p.category ?? 'Other')) counts.bridge++;
    else if (STAKING_CATS.has(p.category ?? 'Other')) counts.liquid++;
    else if (p.category === 'CEX') counts.exchange++;
    else if (!isBoardEligible(p)) counts.versioned++;
    else if (!board.some((row) => row.slug === p.slug)) counts.other++;
  }
  const ledger = [
    { group: 'ranked pre-token', count: counts.ranked, note: 'the board: watchlist plus the early radar below the floor' },
    { group: 'live token, priced comp', count: counts.live, note: 'token trades with a market cap; the fit reads those in rankable categories' },
    { group: 'token recorded, no usable cap', count: counts.recorded, note: 'a token is recorded but no market cap to price it with' },
    { group: 'bridge', count: counts.bridge, note: 'moving value between chains, not a launch of its own' },
    { group: 'liquid staking', count: counts.liquid, note: 'a staked product of a token that already trades' },
    { group: 'exchange', count: counts.exchange, note: 'a centralised exchange product, not a protocol launch' },
    { group: 'versioned or wrapped', count: counts.versioned, note: 'a versioned pool or a wrapped product of another protocol' },
    { group: 'other pre-token', count: counts.other, note: 'pre-token and not rankable for another reason' },
  ];

  const totalImplied = rows.reduce((s, r) => s + r.implied_value_usd, 0);
  const canonical = rows.map((r) => `${r.rank}|${r.slug}|${r.implied_value_usd}`).join('\n');
  const checksum = fnv1a(canonical);
  const onWatchlist = rows.filter((r) => r.on_watchlist).length;

  const radar: Radar = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    bootstrapRounds: BOOTSTRAP_ROUNDS,
    watchlist_size: snapshot.watchlist.length,
    board_size: rows.length,
    early_size: rows.length - onWatchlist,
    live_size: live.length,
    total_protocols: protocols.length,
    total_implied_usd: totalImplied,
    checksum,
    scenario: DEFAULT_SCENARIO,
    fitted: {
      intercept: model.beta[0],
      sizeSlope: coefficientOf(model, 'size'),
      sizeChainsCoef: coefficientOf(model, 'size_x_chains'),
      growthCoef: coefficientOf(model, 'growth'),
      ageCoef: coefficientOf(model, 'age'),
      chainsCoef: coefficientOf(model, 'chains'),
      nameCoef: coefficientOf(model, 'name_len'),
      keptTerms: keptKeys,
      categoryEffects,
      clampLow: CLAMP_LOW,
      clampHigh: CLAMP_HIGH,
      fitMinAgeDays: FIT_MIN_AGE_DAYS,
      trimDelta: TRIM_DELTA,
      trimFraction: TRIM_FRACTION,
    },
    validation: {
      nTraded: fitTokens.length,
      looEvalN: scoredTokens.length,
      nWalkForward: wfPool.length,
      wfTrain: wfTrain.length,
      wfTest: wfTest.length,
      baselineLoo: flat.loo.mean,
      baselineWf: flat.wf.mean,
      baselineLooMedian: flat.loo.median,
      baselineWfMedian: flat.wf.median,
      fittedLoo: fittedLoo.mean,
      fittedWf: fittedWf.mean,
      fittedLooMedian: fittedLoo.median,
      fittedWfMedian: fittedWf.median,
      rangeDrift: drift,
      terms: termRows.map((t) => ({
        label: t.label,
        looWithout: t.looWithout,
        looWith: t.looWith,
        wfWithout: t.wfWithout,
        wfWith: t.wfWith,
        status: t.status,
      })),
      keptTerms: keptKeys,
    },
    odds: {
      variant: odds.variant,
      globalRate: odds.globalRate,
      baseBrier: odds.baseBrier,
      modelBrier: odds.modelBrier,
      ageBuckets: odds.ageBuckets,
      tvlBuckets: odds.tvlBuckets,
      growthUpRate: odds.growthUpRate,
      growthDownRate: odds.growthDownRate,
    },
    honesty,
    ledger,
    rows,
    live,
  };

  return { board, radar };
}

/** The gate's own complaint about a board, or null when the board is sound:
 * enough rows, every watchlist slug covered, values in range, ranks in order. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100) return `board holds ${board.length} rows, fewer than the 100 the gate wants`;
  if (board.length > 4000) return `board holds ${board.length} rows, more than the 4000 the gate allows`;
  const slugs = new Set(board.map((r) => r.slug));
  for (const slug of snapshot.watchlist) {
    if (!slugs.has(slug)) return `watchlist slug ${slug} is missing from the board`;
  }
  for (let i = 0; i < board.length; i++) {
    const row = board[i];
    if (row.rank !== i + 1) return `row ${i} carries rank ${row.rank}, not ${i + 1}`;
    if (!(row.implied_value_usd > 0)) return `row ${row.slug} has no positive implied value`;
    if (row.implied_value_usd > 100_000_000_000_000) return `row ${row.slug} implies more than $100T`;
  }
  return null;
}

/** The dashboard's dataset, as the page reads it. */
export function dataScript(radar: Radar): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
