// Farm plans and farm verdicts. The plan is seven concrete steps, each with
// a cost and a time, generated from the protocol's own category, chain, TVL
// and age -- the same steps the dashboard renders in its detail view, so the
// board and the page never disagree about what farming a protocol means.
//
// A verdict is dollars per hour, not a feeling. The modelled drop is the
// implied value times the drop share times the deposit's share of the
// protocol's TVL; the fees and hours come from the plan's own numbers. FARM
// means the net beats the same money in a T-bill at 4% a year and clears $25
// an hour; MARGINAL means the net is positive but below one of those bars;
// SKIP means the net is negative. The scenario (deposit, drop share, horizon)
// is the reader's to change, and every verdict recomputes from it.

import type { Protocol } from './fit.ts';

export interface Scenario {
  deposit: number;
  dropShare: number;
  horizonWeeks: number;
}

export const DEFAULT_SCENARIO: Scenario = { deposit: 10000, dropShare: 0.07, horizonWeeks: 12 };

/** The T-bill rate the verdicts compare against: 4% a year. */
const TBILL_RATE = 0.04;
/** The net-per-hour bar for a FARM verdict. */
const FARM_HOURLY_BAR = 25;

export interface FeeHours {
  feeFixed: number;
  feeWeekly: number;
  hoursFixed: number;
  hoursWeekly: number;
  hoursMonthly: number;
}

export interface Verdict {
  verdict: 'FARM' | 'MARGINAL' | 'SKIP';
  drop: number;
  fees: number;
  hours: number;
  net: number;
  netPerHour: number;
  tbill: number;
}

function chainOf(p: Protocol): string {
  return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain';
}

/** The working capital the plan puts to work, by the protocol's size. */
function capitalFor(p: Protocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 500;
  if (p.tvl_usd >= 1_000_000_000) return 250;
  if (p.tvl_usd >= 100_000_000) return 120;
  return 60;
}

/** How long the position must stay open, by how long the protocol has listed. */
function holdDaysFor(ageDays: number | null): number {
  if (ageDays === null || ageDays === undefined) return 60;
  if (ageDays < 180) return 90;
  if (ageDays < 365) return 60;
  return 45;
}

/** The qualifying action for the protocol's category: the one thing a farmer
 * does with it that reads as real use. */
function actionFor(p: Protocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0)
    return 'Lend $' + capital + ' of USDC on ' + name + ' (' + chain + ') and leave the loan open so interest keeps accruing.';
  if (c.indexOf('dex') >= 0 || c.indexOf('yield') >= 0 || c.indexOf('leveraged farm') >= 0)
    return 'Add $' + capital + ' of liquidity to the busiest pool on ' + name + ' (' + chain + ') and leave the position in range.';
  if (c.indexOf('bridge') >= 0)
    return 'Bridge $' + capital + ' of USDC to ' + chain + ' through ' + name + ', then put the bridged funds to work in its app.';
  if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0)
    return "Stake $" + capital + " of the chain's staking asset through " + name + ' and hold the receipt token.';
  if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0)
    return 'Deposit $' + capital + ' of USDC as margin on ' + name + ' and open one small hedged trade.';
  if (c.indexOf('prediction') >= 0)
    return 'Fund the account with $' + capital + ' and take one market position on ' + name + '.';
  if (c.indexOf('curat') >= 0 || c.indexOf('allocator') >= 0)
    return 'Allocate $' + capital + ' to a curated vault on ' + name + ' (' + chain + ') and hold the vault shares.';
  if (c.indexOf('stable') >= 0)
    return 'Mint or hold $' + capital + ' of the stable asset through ' + name + ' on ' + chain + '.';
  if (c.indexOf('rwa') >= 0)
    return 'Buy $' + capital + ' of the tokenised asset on ' + name + ' (' + chain + ') and hold it through one yield cycle.';
  if (c.indexOf('insurance') >= 0)
    return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy live.';
  if (c.indexOf('basis') >= 0)
    return 'Deposit $' + capital + ' into the basis strategy on ' + name + ' and let the funding payments accrue.';
  if (c.indexOf('chain') >= 0)
    return 'Bridge $' + capital + ' to the ' + name + ' chain and use two of its native apps in the same week.';
  return 'Put $' + capital + ' of USDC to work in ' + name + ' on ' + chain + ' and keep the position open.';
}

interface PlanStep {
  text: string;
  cost: string;
  time: string;
}

function stepText(step: PlanStep): string {
  let s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
  if (s.length > 600) s = s.slice(0, 596) + '...';
  if (s.length < 20) s += " Hold the position and check the protocol's own page.";
  return s;
}

/** The seven-step farm plan for one protocol, as plain sentences. */
export function farmSteps(p: Protocol): string[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(p.age_days);
  const gas = capital >= 250 ? 8 : 4;
  const steps: PlanStep[] = [
    {
      text: 'Open a fresh wallet that holds only the funds you mean to farm, and keep its recovery phrase on paper, never in a chat or a screenshot.',
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: actionFor(p, capital, chain),
      cost: '$' + capital + ' of capital and about $' + gas + ' of gas',
      time: '15 minutes to set up',
    },
    {
      text: 'Use a second feature of ' + p.name + ' within the same week, a swap, a borrow, a vote or a deposit into another pool, so the wallet reads as a user and not a single deposit.',
      cost: 'about $2 of gas',
      time: '15 minutes',
    },
    {
      text: 'Repeat one qualifying action every week: a deposit, a withdrawal and re-deposit, a swap or a governance vote.',
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: 'Keep the position open for at least ' + hold + ' days, so the activity spans more than one snapshot window.',
      cost: 'the $' + capital + ' stays in the position',
      time: hold + ' days',
    },
    {
      text: "Open the protocol's own points or rewards page from its own site and check the wallet's standing; claim only from a link that page publishes.",
      cost: 'about $2 of gas to claim, and never pay a third party to claim',
      time: '10 minutes',
    },
    {
      text: "Write the wallet, the dates and every transaction hash in a farm log, and re-check the radar each month: if " + p.name + "'s implied value falls out of the top half, unwind the position in two tranches.",
      cost: 'nothing but the log',
      time: '5 minutes a month',
    },
  ];
  return steps.map(stepText);
}

/** The plan's fees and hours, split into the fixed part, the weekly part and
 * the monthly part, so the page can recompute any scenario from them.
 * Fixed: $3 to open the wallet, the setup gas, $2 for the second feature,
 * $2 to claim. Weekly: $2 of gas and 10 minutes of repeats. Monthly: 5
 * minutes of logging. The setup and the second feature and the claim take
 * 45 minutes between them. */
export function feeHoursFor(p: Protocol): FeeHours {
  const capital = capitalFor(p);
  const gas = capital >= 250 ? 8 : 4;
  return {
    feeFixed: 3 + gas + 2 + 2,
    feeWeekly: 2,
    hoursFixed: (5 + 15 + 15 + 10) / 60,
    hoursWeekly: 10 / 60,
    hoursMonthly: 5 / 60,
  };
}

/** One row's farm verdict under a scenario, from its implied value, its TVL
 * and its plan's fees and hours. */
export function verdictFor(
  impliedValue: number,
  tvlUsd: number,
  fees: FeeHours,
  scenario: Scenario,
): Verdict {
  const share = tvlUsd > 0 ? scenario.deposit / tvlUsd : 0;
  const drop = impliedValue * scenario.dropShare * share;
  const feeTotal = fees.feeFixed + fees.feeWeekly * scenario.horizonWeeks;
  const hours = fees.hoursFixed + fees.hoursWeekly * scenario.horizonWeeks + fees.hoursMonthly * (scenario.horizonWeeks / 4);
  const net = drop - feeTotal;
  const netPerHour = hours > 0 ? net / hours : 0;
  const tbill = scenario.deposit * TBILL_RATE * (scenario.horizonWeeks / 52);
  const verdict = net > tbill && netPerHour > FARM_HOURLY_BAR ? 'FARM' : net > 0 ? 'MARGINAL' : 'SKIP';
  return {
    verdict,
    drop: Math.round(drop),
    fees: Math.round(feeTotal),
    hours: Math.round(hours * 100) / 100,
    net: Math.round(net),
    netPerHour: Math.round(netPerHour * 100) / 100,
    tbill: Math.round(tbill),
  };
}
