// Radar three: farm verdicts in dollars per hour.
//
// A farm is worth it only when the modelled drop beats both its own costs
// and the same money sitting in a T-bill. The drop is the implied value —
// the launch value already weighted by the odds the token ever records —
// times the drop share times the farmer's share of the protocol: the drop
// is shared among the farmers in proportion to deposits, and the farming
// cohort is taken as the protocol's own TVL, so a deposit's share is the
// deposit divided by the TVL. Fees are the plan's gas, week by week; hours
// are the plan's hands-on time. The verdict is FARM when the net beats the
// T-bill and clears twenty-five dollars an hour, MARGINAL when the net is
// positive but below one of those bars, and SKIP when the net is negative.
// The deposit, the drop share and the horizon are the reader's to change:
// the page recomputes every verdict from the same arithmetic.

/** The farm scenario the verdicts are computed under. */
export interface Scenario {
  deposit: number;
  dropShare: number;
  horizonWeeks: number;
}

/** The default scenario the board's verdicts are computed under. */
export const DEFAULT_SCENARIO: Scenario = { deposit: 10000, dropShare: 0.07, horizonWeeks: 12 };

/** The T-bill's annual rate, for the same money doing nothing. */
export const TBILL_RATE = 0.04;

/** The net-per-hour a farm must clear to earn FARM. */
export const FARM_HOURLY = 25;

/** A plan's economics: the gas and the hands-on time, split by how they scale. */
export interface FarmEconomics {
  feeFixedUsd: number;
  feeWeeklyUsd: number;
  hoursFixed: number;
  hoursWeekly: number;
  hoursMonthly: number;
}

/** One verdict, with every number behind it. */
export interface Verdict {
  verdict: 'FARM' | 'MARGINAL' | 'SKIP';
  modelledDropUsd: number;
  feesUsd: number;
  handsOnHours: number;
  netUsd: number;
  netPerHourUsd: number;
  tbillUsd: number;
  farmerShare: number;
}

/** A whole-dollar rounding that never returns zero for a positive amount. */
function whole(n: number): number {
  return Math.max(0, Math.round(n));
}

/**
 * One row's verdict under one scenario: the modelled drop, the fees, the
 * hours, the net, the net per hour and the T-bill the same money would earn.
 */
export function verdictFor(impliedValueUsd: number, tvlUsd: number, econ: FarmEconomics, scenario: Scenario): Verdict {
  const farmerShare = tvlUsd > 0 ? scenario.deposit / tvlUsd : 0;
  const modelledDrop = impliedValueUsd * scenario.dropShare * farmerShare;
  const fees = econ.feeFixedUsd + econ.feeWeeklyUsd * scenario.horizonWeeks;
  const hours = econ.hoursFixed + econ.hoursWeekly * scenario.horizonWeeks + econ.hoursMonthly * (scenario.horizonWeeks / 4);
  const net = modelledDrop - fees;
  const netPerHour = hours > 0 ? net / hours : 0;
  const tbill = scenario.deposit * TBILL_RATE * (scenario.horizonWeeks / 52);
  const verdict = net > tbill && netPerHour > FARM_HOURLY ? 'FARM' : net > 0 ? 'MARGINAL' : 'SKIP';
  return {
    verdict,
    modelledDropUsd: whole(modelledDrop),
    feesUsd: whole(fees),
    handsOnHours: Math.round(hours * 100) / 100,
    netUsd: Math.round(net),
    netPerHourUsd: Math.round(netPerHour * 100) / 100,
    tbillUsd: whole(tbill),
    farmerShare,
  };
}
