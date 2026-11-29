// Radar three: the token launch radar's model, rebuilt from the fitted model.
//
// The board ranks every pre-token protocol the snapshot carries that passes
// the watchlist's own exclusion rule, not just the forty on the watchlist. A
// protocol is pre-token when its record carries no token at all, and it is
// rankable when it is not a wrapped, staked or bridged product, not a
// versioned pool and not an exchange product. The watchlist is the floor;
// the early radar is the rest.
//
// The value model is fitted, not assumed. The launch multiple is read off
// the protocols whose token already trades by a log-linear fit on their
// market-cap-to-TVL ratios, and every term in it survives two held-out
// tests before it is kept. Token odds come from the peers' own record of
// how long protocols ran before recording a token. Every implied value
// carries a range from bootstrap refits of the fitted model, and every row
// carries a farm verdict in dollars per hour. The dashboard recomputes each
// row from the same figures, so the page and the board are the same
// arithmetic, and the ledger accounts for every one of the snapshot's 758
// protocols in exactly one named group.

import { fitValidated, predictLogRatio, predictMultiple, quantile, rangeHonesty, refitBootstrap, mulberry32 } from './fit.ts';
import type { FittedModel, TradedPoint, Validation } from './fit.ts';
import { fitOdds, tokenOdds } from './odds.ts';
import type { OddsModel, OddsPoint } from './odds.ts';
import { DEFAULT_SCENARIO, verdictFor } from './verdict.ts';
import type { FarmEconomics, Scenario, Verdict } from './verdict.ts';

/** One protocol as the sealed snapshot carries it: exactly ten fields. */
export interface SnapProtocol {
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
}

/** The whole sealed snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapProtocol[];
  watchlist: string[];
}

/** The model's version label: the dashboard names it beside the figures. */
export const MODEL_VERSION = 'radar-3';

/** How many live-token protocols the dashboard's live view carries, by market cap. */
export const LIVE_ROWS = 24;

/** Bootstrap rounds for the ranges, and for the range-honesty check. */
export const BOOTSTRAP_ROUNDS = 200;
export const HONESTY_ROUNDS = 100;
export const BOOTSTRAP_SEED = 20261114;
export const HONESTY_SEED = 20261115;

/** One farm step: the action, what it costs, how long it takes, and the numbers behind them. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
  gas_usd: number;
  hours: number;
  per_week: boolean;
  per_month: boolean;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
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
  token_status: 'pre-token';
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
    category_effect: number;
    growth_term: number;
    age_term: number;
    chains_term: number;
    age_days: number | null;
  };
  verdict: string;
  modelled_drop_usd: number;
  fees_usd: number;
  hands_on_hours: number;
  net_usd: number;
  net_per_hour_usd: number;
  tbill_usd: number;
  farm_steps: string[];
}

/** The dashboard's compact view of one row; the page recomputes the row and its verdict from it. */
export interface RadarRow {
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
  range_p25_usd: number;
  range_p75_usd: number;
  range_p10_usd: number;
  range_p90_usd: number;
  rank_low: number;
  rank_high: number;
  intercept: number;
  size_term: number;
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

/** A live-token protocol: its token already trades, so the board shows the market's own value. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  mcap_tvl: number | null;
}

/** One ledger group: every protocol in the snapshot sits in exactly one. */
export interface LedgerGroup {
  group: string;
  count: number;
  note: string;
}

/** One category's fitted effect, read off its traded protocols. */
export interface CategoryEffect {
  category: string;
  effect: number;
  samples: number;
}

/** The fitted model's coefficients, for the dashboard's model panel. */
export interface FittedSummary {
  intercept: number;
  sizeSlope: number;
  growthCoef: number;
  ageCoef: number;
  chainsCoef: number;
  nameCoef: number;
  keptTerms: string[];
  categoryEffects: CategoryEffect[];
  clampLow: number;
  clampHigh: number;
}

/** Everything the dashboard renders, from the snapshot. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  total_protocols: number;
  total_implied_usd: number;
  checksum: string;
  scenario: Scenario;
  fitted: FittedSummary;
  validation: Validation;
  odds: OddsModel;
  honesty: { n: number; inP25P75: number; inP10P90: number };
  ledger: LedgerGroup[];
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Whole days from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** A whole number rounded to four decimals. */
function round4(n: number): number {
  return Math.round(n * 1e4) / 1e4;
}

/** Whether a protocol's record carries no token at all. */
export function isPreToken(p: SnapProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** The watchlist's exclusion rule, as the snapshot's own fields allow it to be read. */
const EXCLUDED_CATEGORY = /^(Bridge|Canonical Bridge|Liquid Staking|Liquid Restaking|Restaked BTC|CEX)$/;
const VERSIONED_NAME = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const EXCHANGE_NAME = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** The exclusion rule on its own: not a wrapped, staked, bridged, versioned or exchange product. */
export function passesExclusion(p: SnapProtocol): boolean {
  if (p.category !== null && EXCLUDED_CATEGORY.test(p.category)) return false;
  if (VERSIONED_NAME.test(p.name)) return false;
  if (EXCHANGE_NAME.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  return true;
}

/** Whether a protocol is one the board may rank: pre-token and not a wrapped, staked, bridged, versioned or exchange product. */
export function isRankable(p: SnapProtocol): boolean {
  if (!isPreToken(p)) return false;
  return passesExclusion(p);
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 500;
  if (p.tvl_usd >= 1_000_000_000) return 250;
  if (p.tvl_usd >= 100_000_000) return 120;
  return 60;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 60;
  if (age < 180) return 90;
  if (age < 365) return 60;
  return 45;
}

/** The category's one action, in the words a farmer can follow. */
function actionFor(p: SnapProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Lend $${capital} of USDC on ${name} (${chain}) and leave the loan open so interest keeps accruing.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Add $${capital} of liquidity to the busiest pool on ${name} (${chain}) and leave the position in range.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name}, then put the bridged funds to work in its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and hold the receipt token.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedged trade.`;
  if (c.includes('prediction')) return `Fund the account with $${capital} and take one market position on ${name}.`;
  if (c.includes('curat') || c.includes('allocator')) return `Allocate $${capital} to a curated vault on ${name} (${chain}) and hold the vault shares.`;
  if (c.includes('stable')) return `Mint or hold $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa')) return `Buy $${capital} of the tokenised asset on ${name} (${chain}) and hold it through one yield cycle.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy live.`;
  if (c.includes('basis')) return `Deposit $${capital} into the basis strategy on ${name} and let the funding payments accrue.`;
  if (c.includes('chain')) return `Bridge $${capital} to the ${name} chain and use two of its native apps in the same week.`;
  return `Put $${capital} of USDC to work in ${name} on ${chain} and keep the position open.`;
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/**
 * A protocol's farm plan: seven steps, each an action with a cost, a time,
 * and the gas and hours behind them, so the verdict's arithmetic and the
 * plan's words are the same numbers. The plan is derived from the
 * protocol's own record (category, chains, TVL, age), never from a
 * hand-written list of names.
 */
export function farmSteps(p: SnapProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const coreGas = capital >= 250 ? 8 : 4;
  const steps: FarmStep[] = [];
  steps.push({
    text: `Open a fresh wallet that holds only the funds you mean to farm, and keep its recovery phrase on paper, never in a chat or a screenshot.`,
    cost: 'under $3 of gas for the first transaction',
    time: '5 minutes',
    gas_usd: 3,
    hours: 5 / 60,
    per_week: false,
    per_month: false,
  });
  steps.push({
    text: actionFor(p, capital, chain),
    cost: `$${capital} of capital and about $${coreGas} of gas`,
    time: '15 minutes to set up',
    gas_usd: coreGas,
    hours: 15 / 60,
    per_week: false,
    per_month: false,
  });
  steps.push({
    text: `Use a second feature of ${p.name} within the same week, a swap, a borrow, a vote or a deposit into another pool, so the wallet reads as a user and not a single deposit.`,
    cost: 'about $2 of gas',
    time: '15 minutes',
    gas_usd: 2,
    hours: 15 / 60,
    per_week: false,
    per_month: false,
  });
  steps.push({
    text: `Repeat one qualifying action every week: a deposit, a withdrawal and re-deposit, a swap or a governance vote.`,
    cost: 'about $2 of gas a week',
    time: '10 minutes a week',
    gas_usd: 2,
    hours: 10 / 60,
    per_week: true,
    per_month: false,
  });
  steps.push({
    text: `Keep the position open for at least ${hold} days, so the activity spans more than one snapshot window.`,
    cost: `the $${capital} stays in the position`,
    time: `${hold} days`,
    gas_usd: 0,
    hours: 0,
    per_week: false,
    per_month: false,
  });
  steps.push({
    text: `Open the protocol's own points or rewards page from its own site and check the wallet's standing; claim only from a link that page publishes.`,
    cost: 'about $2 of gas to claim, and never pay a third party to claim',
    time: '10 minutes',
    gas_usd: 2,
    hours: 10 / 60,
    per_week: false,
    per_month: false,
  });
  steps.push({
    text: `Write the wallet, the dates and every transaction hash in a farm log, and re-check the radar each month: if ${p.name}'s implied value falls out of the top half, unwind the position in two tranches.`,
    cost: 'nothing but the log',
    time: '5 minutes a month',
    gas_usd: 0,
    hours: 5 / 60,
    per_week: false,
    per_month: true,
  });
  return steps;
}

/** A plan's economics, split by how the gas and hours scale with the horizon. */
export function farmEconomics(steps: FarmStep[]): FarmEconomics {
  let feeFixed = 0;
  let feeWeekly = 0;
  let hoursFixed = 0;
  let hoursWeekly = 0;
  let hoursMonthly = 0;
  for (const s of steps) {
    if (s.per_week) {
      feeWeekly += s.gas_usd;
      hoursWeekly += s.hours;
    } else if (s.per_month) {
      hoursMonthly += s.hours;
    } else {
      feeFixed += s.gas_usd;
      hoursFixed += s.hours;
    }
  }
  return { feeFixedUsd: feeFixed, feeWeeklyUsd: feeWeekly, hoursFixed, hoursWeekly, hoursMonthly };
}

/** The traded protocols, reduced to the figures the fit reads. The fit reads
 * only protocols comparable to the board's subjects: the same exclusion rule
 * as the board, so a centralised exchange token or a bridged product never
 * sets the multiple a pre-token protocol is valued at. */
export function tradedPoints(snapshot: Snapshot): TradedPoint[] {
  const points: TradedPoint[] = [];
  for (const p of snapshot.protocols) {
    if (isPreToken(p)) continue;
    if (!passesExclusion(p)) continue;
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    points.push({
      slug: p.slug,
      name: p.name,
      category: p.category ?? 'Other',
      tvl: p.tvl_usd,
      ratio,
      logRatio: Math.log(ratio),
      logTvl: Math.log(p.tvl_usd / 100_000_000),
      growth: finite(p.change_7d, 0),
      ageDays: ageDays(snapshot.as_of, p.listed_at),
      chains: Math.max(1, p.chains.length),
      listedAt: p.listed_at,
      nameLen: p.name.length,
    });
  }
  points.sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  return points;
}

/** The odds points: every protocol in the snapshot, with its token status. */
export function oddsPoints(snapshot: Snapshot): OddsPoint[] {
  return snapshot.protocols.map((p) => ({
    slug: p.slug,
    ageDays: ageDays(snapshot.as_of, p.listed_at),
    tvl: p.tvl_usd,
    growth: p.change_7d,
    hasToken: !isPreToken(p),
  }));
}

/**
 * The ledger: every protocol in the snapshot in exactly one named group.
 * The groups are checked in order, so a protocol can only ever land in one.
 */
export function ledgerGroups(snapshot: Snapshot): LedgerGroup[] {
  const counts = new Map<string, number>();
  const bump = (group: string): void => counts.set(group, (counts.get(group) ?? 0) + 1);
  for (const p of snapshot.protocols) {
    if (isRankable(p)) {
      bump('ranked pre-token');
    } else if (!isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0) {
      bump('live token, priced comp');
    } else if (!isPreToken(p)) {
      bump('token recorded, no usable cap');
    } else if (p.category === 'Bridge' || p.category === 'Canonical Bridge') {
      bump('bridge');
    } else if (p.category === 'Liquid Staking' || p.category === 'Liquid Restaking' || p.category === 'Restaked BTC') {
      bump('liquid staking');
    } else if (p.category === 'CEX' || EXCHANGE_NAME.test(p.name)) {
      bump('exchange');
    } else if (VERSIONED_NAME.test(p.name) || WRAPPED_WORD.test(p.name)) {
      bump('versioned or wrapped');
    } else {
      bump('other pre-token');
    }
  }
  const defs: { group: string; note: string }[] = [
    { group: 'ranked pre-token', note: 'the board: watchlist plus the early radar below the floor' },
    { group: 'live token, priced comp', note: 'token trades with a market cap; the fit reads those in rankable categories' },
    { group: 'token recorded, no usable cap', note: 'a token is recorded but no market cap to price it with' },
    { group: 'bridge', note: 'moving value between chains, not a launch of its own' },
    { group: 'liquid staking', note: 'a staked product of a token that already trades' },
    { group: 'exchange', note: 'a centralised exchange product, not a protocol launch' },
    { group: 'versioned or wrapped', note: 'a versioned pool or a wrapped product of another protocol' },
    { group: 'other pre-token', note: 'pre-token and not rankable for another reason' },
  ];
  return defs.map((d) => ({ group: d.group, count: counts.get(d.group) ?? 0, note: d.note }));
}

/** FNV-1a, 32-bit, over the UTF-8 bytes of a string: the integrity strip's checksum. */
export function fnv1a(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let h = 0x811c9dc5;
  for (const b of bytes) {
    h ^= b;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** The board's canonical form: one line per row, rank, slug and implied value. */
export function boardCanonical(board: BoardRow[]): string {
  return board.map((r) => `${r.rank}|${r.slug}|${r.implied_value_usd}`).join('\n');
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot): {
  board: BoardRow[];
  fitted: FittedModel;
  validation: Validation;
  oddsModel: OddsModel;
  honesty: { n: number; inP25P75: number; inP10P90: number };
  ledger: LedgerGroup[];
} {
  const traded = tradedPoints(snapshot);
  const oddsPts = oddsPoints(snapshot);
  const { model: fitted, validation } = fitValidated(traded);
  const oddsModel = fitOdds(oddsPts);
  const honesty = rangeHonesty(traded, fitted.keptTerms, HONESTY_ROUNDS, HONESTY_SEED);
  const ledger = ledgerGroups(snapshot);

  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, SnapProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p)) chosen.set(p.slug, p);
  }

  const featuresOf = (p: SnapProtocol, age: number | null): { logTvl: number; growth: number; ageDays: number | null; chains: number; category: string; nameLen: number } => ({
    logTvl: Math.log(p.tvl_usd / 100_000_000),
    growth: finite(p.change_7d, 0),
    ageDays: age,
    chains: Math.max(1, p.chains.length),
    category: p.category ?? 'Other',
    nameLen: p.name.length,
  });

  const oddsBasisOf = (age: number | null): string => {
    if (age === null) {
      const n = oddsPts.length;
      const hits = oddsPts.filter((o) => o.hasToken).length;
      return `${Math.round((hits / n) * 100)}% of all ${n} protocols hold a token`;
    }
    const bucket = oddsModel.ageBuckets.find((b) => {
      if (age <= 180) return b.label === 'listed 0-180d';
      if (age <= 365) return b.label === 'listed 181-365d';
      if (age <= 730) return b.label === 'listed 1-2y';
      if (age <= 1460) return b.label === 'listed 2-4y';
      return b.label === 'listed 4y+';
    });
    if (bucket === undefined) return `${Math.round(oddsModel.globalRate * 100)}% of all protocols hold a token`;
    return `${Math.round(bucket.rate * 100)}% of the ${bucket.n} protocols ${bucket.label} hold a token`;
  };

  const scored = [...chosen.values()].map((p) => {
    const age = ageDays(snapshot.as_of, p.listed_at);
    const f = featuresOf(p, age);
    const multiple = predictMultiple(fitted, f);
    const valueIfLaunches = Math.round(p.tvl_usd * multiple);
    const odds = tokenOdds({ slug: p.slug, ageDays: age, tvl: p.tvl_usd, growth: p.change_7d, hasToken: false }, oddsPts, oddsModel);
    const implied = Math.round(valueIfLaunches * odds);
    const steps = farmSteps(p, age);
    const econ = farmEconomics(steps);
    const verdict = verdictFor(implied, p.tvl_usd, econ, DEFAULT_SCENARIO);
    const sizeTerm = fitted.sizeSlope * f.logTvl;
    const categoryEffect = fitted.keptTerms.includes('category') ? fitted.categoryEffects.get(f.category) ?? 0 : 0;
    const growthTerm = fitted.keptTerms.includes('growth') ? fitted.growthCoef * (f.growth / 100) : 0;
    const ageTerm = fitted.keptTerms.includes('age') ? fitted.ageCoef * (age === null ? fitted.medianAgeLn : Math.log(age + 1)) : 0;
    const chainsTerm = fitted.keptTerms.includes('chains') ? fitted.chainsCoef * Math.log(Math.max(1, f.chains)) : 0;
    return { p, age, f, multiple, valueIfLaunches, odds, implied, steps, econ, verdict, sizeTerm, categoryEffect, growthTerm, ageTerm, chainsTerm };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));

  // Ranges and rank ranges from bootstrap refits of the fitted model. The
  // value ranges are prediction intervals: each refit's prediction plus one
  // of its own residuals, so they carry the noise a real cap carries. The
  // rank ranges come from the refits' point predictions, without residuals.
  const rand = mulberry32(BOOTSTRAP_SEED);
  const fits: { model: FittedModel; residuals: number[] }[] = [];
  for (let i = 0; i < BOOTSTRAP_ROUNDS; i++) fits.push(refitBootstrap(traded, fitted.keptTerms, fitted.medianAgeLn, rand));
  const perRow: { values: number[]; rankLow: number; rankHigh: number }[] = scored.map(() => ({ values: [], rankLow: Number.POSITIVE_INFINITY, rankHigh: 0 }));
  for (const fit of fits) {
    const implieds = scored.map((s) => s.p.tvl_usd * predictMultiple(fit.model, s.f) * s.odds);
    const order = implieds.map((v, i) => ({ v, i })).sort((a, b) => b.v - a.v || (scored[a.i]!.p.slug < scored[b.i]!.p.slug ? -1 : 1));
    order.forEach((o, pos) => {
      const slot = perRow[o.i]!;
      slot.rankLow = Math.min(slot.rankLow, pos + 1);
      slot.rankHigh = Math.max(slot.rankHigh, pos + 1);
    });
    scored.forEach((s, i) => {
      const r = fit.residuals[Math.floor(rand() * fit.residuals.length)]!;
      perRow[i]!.values.push(s.p.tvl_usd * Math.exp(predictLogRatio(fit.model, s.f) + r) * s.odds);
    });
  }

  const board: BoardRow[] = scored.map((s, i) => {
    const slot = perRow[i]!;
    const values = [...slot.values].sort((a, b) => a - b);
    return {
      rank: i + 1,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      mcap_usd: s.p.mcap_usd,
      listed_at: s.p.listed_at,
      gecko_id: s.p.gecko_id,
      symbol: s.p.symbol,
      token_status: 'pre-token',
      age_days: s.age,
      implied_value_usd: s.implied,
      model: {
        fitted_multiple: s.multiple,
        value_if_launches_usd: s.valueIfLaunches,
        token_odds: s.odds,
        odds_basis: oddsBasisOf(s.age),
        range_p25_usd: Math.round(quantile(values, 0.25)),
        range_p75_usd: Math.round(quantile(values, 0.75)),
        range_p10_usd: Math.round(quantile(values, 0.1)),
        range_p90_usd: Math.round(quantile(values, 0.9)),
        rank_low: slot.rankLow,
        rank_high: slot.rankHigh,
        intercept: fitted.intercept,
        size_term: s.sizeTerm,
        category_effect: s.categoryEffect,
        growth_term: s.growthTerm,
        age_term: s.ageTerm,
        chains_term: s.chainsTerm,
        age_days: s.age,
      },
      verdict: s.verdict.verdict,
      modelled_drop_usd: s.verdict.modelledDropUsd,
      fees_usd: s.verdict.feesUsd,
      hands_on_hours: s.verdict.handsOnHours,
      net_usd: s.verdict.netUsd,
      net_per_hour_usd: s.verdict.netPerHourUsd,
      tbill_usd: s.verdict.tbillUsd,
      farm_steps: s.steps.map(stepText),
    };
  });
  return { board, fitted, validation, oddsModel, honesty, ledger };
}

/** The live-token protocols, by market cap, for the dashboard's live-token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      mcap_tvl: p.mcap_usd !== null && p.tvl_usd > 0 ? round4(p.mcap_usd / p.tvl_usd) : null,
    }));
}

/** A board row's compact form for data.js, with the farm economics the page's verdicts need. */
export function radarRow(row: BoardRow, steps: FarmStep[], onWatchlist: boolean): RadarRow {
  const econ = farmEconomics(steps);
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    value_if_launches_usd: row.model.value_if_launches_usd,
    fitted_multiple: row.model.fitted_multiple,
    token_odds: row.model.token_odds,
    odds_basis: row.model.odds_basis,
    range_p25_usd: row.model.range_p25_usd,
    range_p75_usd: row.model.range_p75_usd,
    range_p10_usd: row.model.range_p10_usd,
    range_p90_usd: row.model.range_p90_usd,
    rank_low: row.model.rank_low,
    rank_high: row.model.rank_high,
    intercept: row.model.intercept,
    size_term: row.model.size_term,
    category_effect: row.model.category_effect,
    growth_term: row.model.growth_term,
    age_term: row.model.age_term,
    chains_term: row.model.chains_term,
    verdict: row.verdict,
    modelled_drop_usd: row.modelled_drop_usd,
    fees_usd: row.fees_usd,
    hands_on_hours: row.hands_on_hours,
    net_usd: row.net_usd,
    net_per_hour_usd: row.net_per_hour_usd,
    fee_fixed_usd: econ.feeFixedUsd,
    fee_weekly_usd: econ.feeWeeklyUsd,
    hours_fixed: econ.hoursFixed,
    hours_weekly: econ.hoursWeekly,
    hours_monthly: econ.hoursMonthly,
    on_watchlist: onWatchlist,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const { board, fitted, validation, oddsModel, honesty, ledger } = buildBoard(snapshot);
  const live = liveRows(snapshot);
  const traded = tradedPoints(snapshot);
  const byCat = new Map<string, number>();
  for (const p of traded) byCat.set(p.category, (byCat.get(p.category) ?? 0) + 1);
  const categoryEffects: CategoryEffect[] = [...fitted.categoryEffects.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([category, effect]) => ({ category, effect, samples: byCat.get(category) ?? 0 }));
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const rows = board.map((r) => {
    const p = index.get(r.slug)!;
    return radarRow(r, farmSteps(p, r.age_days), snapshot.watchlist.includes(r.slug));
  });
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const totalImplied = board.reduce((s, r) => s + r.implied_value_usd, 0);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    bootstrapRounds: BOOTSTRAP_ROUNDS,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    total_protocols: snapshot.protocols.length,
    total_implied_usd: totalImplied,
    checksum: fnv1a(boardCanonical(board)),
    scenario: { ...DEFAULT_SCENARIO },
    fitted: {
      intercept: fitted.intercept,
      sizeSlope: fitted.sizeSlope,
      growthCoef: fitted.growthCoef,
      ageCoef: fitted.ageCoef,
      chainsCoef: fitted.chainsCoef,
      nameCoef: fitted.nameCoef,
      keptTerms: [...fitted.keptTerms],
      categoryEffects,
      clampLow: fitted.clampLow,
      clampHigh: fitted.clampHigh,
    },
    validation,
    odds: oddsModel,
    honesty,
    ledger,
    rows,
    live,
  };
  return { board, radar };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) {
      return `${r.slug} has implied value ${r.implied_value_usd}`;
    }
    if (!(r.model.token_odds > 0 && r.model.token_odds < 1)) return `${r.slug} has token odds ${r.model.token_odds}`;
    if (!(r.model.range_p10_usd <= r.model.range_p25_usd && r.model.range_p25_usd <= r.model.range_p75_usd && r.model.range_p75_usd <= r.model.range_p90_usd)) {
      return `${r.slug} has ranges out of order`;
    }
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
