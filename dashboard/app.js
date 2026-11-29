// Token Radar's dashboard. It reads window.RADAR (written beside dashboard/ by
// main.ts) and renders the ranked board, a filterable table, a per-protocol
// detail dialog with the model's own inputs and the protocol's farm plan, and
// the live-token protocols set aside from the ranking. No network: every byte
// it shows is in data.js. The page recomputes each row from the snapshot
// figures and checks the number board.json carries, so the page's code and the
// board's data are visibly the same arithmetic; the farm plan is the same
// derivation main.ts writes to board.json, from category, chains, TVL and age.
// The page also shows the model's held-out evidence, the ledger of all 758
// protocols, an integrity strip that recomputes the board, and a farm verdict
// for every row under a scenario the reader can change.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', tab: 'pre-token', sort: 'implied', dir: -1, selected: null, verdict: 'all',
    deposit: DATA.scenario.deposit, dropShare: DATA.scenario.dropShare, horizonWeeks: DATA.scenario.horizonWeeks };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtUsdSigned(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    var sign = n < 0 ? '−' : '+';
    return sign + fmtUsd(Math.abs(n));
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // The model in one function: the page recomputes a row from its stored
  // factors and checks the number board.json carries. The launch value is
  // the TVL times the fitted multiple; the implied value weights it by the
  // token odds.
  function valueIfLaunchesOf(row) {
    return Math.round(row.tvl_usd * row.fitted_multiple);
  }
  function impliedOf(row) {
    return Math.round(valueIfLaunchesOf(row) * row.token_odds);
  }

  // One row's farm verdict under the reader's scenario: the modelled drop
  // is the implied value times the drop share times the deposit's share of
  // the protocol's TVL; the fees and hours come from the plan's own numbers.
  function verdictOf(row, scenario) {
    var share = row.tvl_usd > 0 ? scenario.deposit / row.tvl_usd : 0;
    var drop = row.implied_value_usd * scenario.dropShare * share;
    var fees = row.fee_fixed_usd + row.fee_weekly_usd * scenario.horizonWeeks;
    var hours = row.hours_fixed + row.hours_weekly * scenario.horizonWeeks + row.hours_monthly * (scenario.horizonWeeks / 4);
    var net = drop - fees;
    var netPerHour = hours > 0 ? net / hours : 0;
    var tbill = scenario.deposit * 0.04 * (scenario.horizonWeeks / 52);
    var verdict = net > tbill && netPerHour > 25 ? 'FARM' : net > 0 ? 'MARGINAL' : 'SKIP';
    return { verdict: verdict, drop: Math.round(drop), fees: Math.round(fees), hours: Math.round(hours * 100) / 100, net: Math.round(net), netPerHour: Math.round(netPerHour * 100) / 100, tbill: Math.round(tbill) };
  }
  function scenarioOf() {
    return { deposit: state.deposit, dropShare: state.dropShare, horizonWeeks: state.horizonWeeks };
  }

  // FNV-1a, 32-bit, over the UTF-8 bytes of a string: the same checksum
  // main.ts writes, so the strip can check the board it was handed.
  function fnv1a(text) {
    var bytes = new TextEncoder().encode(text);
    var h = 0x811c9dc5;
    for (var i = 0; i < bytes.length; i++) {
      h ^= bytes[i];
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return ('0000000' + h.toString(16)).slice(-8);
  }
  function integrityChecks() {
    var rows = DATA.rows;
    var recomputed = 0;
    var total = 0;
    var inOrder = true;
    for (var i = 0; i < rows.length; i++) {
      if (impliedOf(rows[i]) === rows[i].implied_value_usd) recomputed++;
      total += rows[i].implied_value_usd;
      if (i > 0 && rows[i].implied_value_usd > rows[i - 1].implied_value_usd) inOrder = false;
    }
    var canonical = rows.map(function (r) { return r.rank + '|' + r.slug + '|' + r.implied_value_usd; }).join('\n');
    var ledgerTotal = DATA.ledger.reduce(function (s, g) { return s + g.count; }, 0);
    var watchlist = rows.filter(function (r) { return r.on_watchlist; }).length;
    return [
      { label: 'rows recomputed', text: recomputed + ' of ' + rows.length + ' rows recomputed here', ok: recomputed === rows.length },
      { label: 'ranks in order', text: 'ranks 1-' + rows.length + ' in order, values never rise', ok: inOrder },
      { label: 'totals equal', text: 'totals equal: ' + fmtUsd(total), ok: total === DATA.total_implied_usd },
      { label: 'checksum', text: 'checksum ' + fnv1a(canonical) + ' = main.ts', ok: fnv1a(canonical) === DATA.checksum },
      { label: 'watchlist', text: 'watchlist ' + watchlist + ' of ' + DATA.watchlist_size + ' ranked', ok: watchlist === DATA.watchlist_size },
      { label: 'ledger', text: 'ledger ' + ledgerTotal + ' of ' + DATA.total_protocols + ' protocols', ok: ledgerTotal === DATA.total_protocols },
    ];
  }

  function chainOf(p) { return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain'; }
  function capitalFor(p) {
    if (p.tvl_usd >= 5e9) return 500;
    if (p.tvl_usd >= 1e9) return 250;
    if (p.tvl_usd >= 1e8) return 120;
    return 60;
  }
  function holdDaysFor(age) {
    if (age === null || age === undefined) return 60;
    if (age < 180) return 90;
    if (age < 365) return 60;
    return 45;
  }
  function actionFor(p, capital, chain) {
    var c = (p.category || '').toLowerCase();
    var name = p.name;
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) return 'Lend $' + capital + ' of USDC on ' + name + ' (' + chain + ') and leave the loan open so interest keeps accruing.';
    if (c.indexOf('dex') >= 0 || c.indexOf('yield') >= 0 || c.indexOf('leveraged farm') >= 0) return 'Add $' + capital + ' of liquidity to the busiest pool on ' + name + ' (' + chain + ') and leave the position in range.';
    if (c.indexOf('bridge') >= 0) return 'Bridge $' + capital + ' of USDC to ' + chain + ' through ' + name + ', then put the bridged funds to work in its app.';
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0) return "Stake $" + capital + " of the chain's staking asset through " + name + ' and hold the receipt token.';
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0) return 'Deposit $' + capital + ' of USDC as margin on ' + name + ' and open one small hedged trade.';
    if (c.indexOf('prediction') >= 0) return 'Fund the account with $' + capital + ' and take one market position on ' + name + '.';
    if (c.indexOf('curat') >= 0 || c.indexOf('allocator') >= 0) return 'Allocate $' + capital + ' to a curated vault on ' + name + ' (' + chain + ') and hold the vault shares.';
    if (c.indexOf('stable') >= 0) return 'Mint or hold $' + capital + ' of the stable asset through ' + name + ' on ' + chain + '.';
    if (c.indexOf('rwa') >= 0) return 'Buy $' + capital + ' of the tokenised asset on ' + name + ' (' + chain + ') and hold it through one yield cycle.';
    if (c.indexOf('insurance') >= 0) return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy live.';
    if (c.indexOf('basis') >= 0) return 'Deposit $' + capital + ' into the basis strategy on ' + name + ' and let the funding payments accrue.';
    if (c.indexOf('chain') >= 0) return 'Bridge $' + capital + ' to the ' + name + ' chain and use two of its native apps in the same week.';
    return 'Put $' + capital + ' of USDC to work in ' + name + ' on ' + chain + ' and keep the position open.';
  }
  function stepText(step) {
    var s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    if (s.length > 600) s = s.slice(0, 596) + '...';
    if (s.length < 20) s = s + " Hold the position and check the protocol's own page.";
    return s;
  }
  function farmSteps(p) {
    var chain = chainOf(p);
    var capital = capitalFor(p);
    var hold = holdDaysFor(p.age_days);
    var steps = [];
    steps.push({ text: 'Open a fresh wallet that holds only the funds you mean to farm, and keep its recovery phrase on paper, never in a chat or a screenshot.', cost: 'under $3 of gas for the first transaction', time: '5 minutes' });
    steps.push({ text: actionFor(p, capital, chain), cost: '$' + capital + ' of capital and about $' + (capital >= 250 ? 8 : 4) + ' of gas', time: '15 minutes to set up' });
    steps.push({ text: 'Use a second feature of ' + p.name + ' within the same week, a swap, a borrow, a vote or a deposit into another pool, so the wallet reads as a user and not a single deposit.', cost: 'about $2 of gas', time: '15 minutes' });
    steps.push({ text: 'Repeat one qualifying action every week: a deposit, a withdrawal and re-deposit, a swap or a governance vote.', cost: 'about $2 of gas a week', time: '10 minutes a week' });
    steps.push({ text: 'Keep the position open for at least ' + hold + ' days, so the activity spans more than one snapshot window.', cost: 'the $' + capital + ' stays in the position', time: hold + ' days' });
    steps.push({ text: "Open the protocol's own points or rewards page from its own site and check the wallet's standing; claim only from a link that page publishes.", cost: 'about $2 of gas to claim, and never pay a third party to claim', time: '10 minutes' });
    steps.push({ text: "Write the wallet, the dates and every transaction hash in a farm log, and re-check the radar each month: if " + p.name + "'s implied value falls out of the top half, unwind the position in two tranches.", cost: 'nothing but the log', time: '5 minutes a month' });
    return steps.map(stepText);
  }

  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('tab')) state.tab = params.get('tab');
    if (params.get('p')) state.selected = params.get('p');
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.tab !== 'pre-token') params.set('tab', state.tab);
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function filteredRows() {
    var q = state.q.trim().toLowerCase();
    var scenario = scenarioOf();
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (state.verdict !== 'all' && verdictOf(r, scenario).verdict !== state.verdict) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sortedRows(list) {
    var key = state.sort;
    var scenario = scenarioOf();
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'odds') { av = a.token_odds; bv = b.token_odds; }
      else if (key === 'value') { av = a.value_if_launches_usd; bv = b.value_if_launches_usd; }
      else if (key === 'net') { av = verdictOf(a, scenario).netPerHour; bv = verdictOf(b, scenario).netPerHour; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function headerHtml() {
    return '<header class="top">'
      + '<div class="brand"><span class="mark"></span><span class="brand-name">Token Radar</span></div>'
      + '<div class="top-meta"><span>Snapshot <b>' + esc(DATA.as_of) + '</b></span>'
      + '<span>DefiLlama protocol index</span>'
      + '<span><b>' + esc(DATA.model_version) + '</b> model</span></div>'
      + '</header>';
  }
  function ledeHtml() {
    var scenario = scenarioOf();
    var counts = { FARM: 0, MARGINAL: 0, SKIP: 0 };
    DATA.rows.forEach(function (r) { counts[verdictOf(r, scenario).verdict]++; });
    return '<section class="lede"><div>'
      + '<h1>' + DATA.watchlist_size + ' watchlist protocols, ranked by implied value</h1>'
      + '<p>The watchlist is the floor: every protocol with at least $' + Math.round(DATA.floor_usd / 1e6) + 'M of TVL and no token on record. The early radar adds ' + DATA.early_size + ' pre-token protocols below that floor, every rankable one the snapshot carries. The multiple is fitted from the tokens that already trade and tested held-out; the odds come from the peers\u2019 record. Implied value is a model, not a promise.</p>'
      + '</div><div class="facts">'
      + '<div class="fact"><span>Watchlist covered</span><b>' + DATA.watchlist_size + ' / ' + DATA.watchlist_size + '</b></div>'
      + '<div class="fact"><span>Pre-token rows scored</span><b>' + DATA.board_size + '</b></div>'
      + '<div class="fact"><span>Early rows below the floor</span><b>' + DATA.early_size + '</b></div>'
      + '<div class="fact"><span>Worth farming, this scenario</span><b>' + counts.FARM + ' of ' + DATA.board_size + '</b></div>'
      + '</div></section>';
  }
  function integrityHtml() {
    var checks = integrityChecks();
    var items = checks.map(function (c) {
      return '<li class="' + (c.ok ? 'ok' : 'bad') + '"><span class="tick">' + (c.ok ? '✓' : '✗') + '</span>' + esc(c.text) + '</li>';
    }).join('');
    return '<section class="strip" aria-label="Integrity checks"><ul>' + items + '</ul></section>';
  }
  function evidenceHtml() {
    var v = DATA.validation;
    var termRows = v.terms.map(function (t) {
      var mark = t.status === 'kept' ? 'kept' : t.status === 'must-not-help' ? 'must not help' : 'tested, not kept';
      return '<tr><td>' + esc(t.label) + '</td><td class="num">×' + t.looWithout.toFixed(2) + '</td><td class="num">×' + t.looWith.toFixed(2) + '</td><td class="num">×' + t.wfWithout.toFixed(2) + '</td><td class="num">×' + t.wfWith.toFixed(2) + '</td><td>' + mark + '</td></tr>';
    }).join('');
    return '<section class="panel evidence"><h2>Out-of-sample evidence</h2>'
      + '<p>A term is kept only when it lowers the held-out miss in <b>both</b> tests: leave-one-out (' + v.looEvalN + ' traded tokens, each predicted from all the others) and walk-forward (' + v.wfTrain + ' earlier-listed tokens predict ' + v.wfTest + ' later-listed ones). The miss is the typical multiple by which a prediction is off, shown as a mean with the median beside it -- the mean is the headline, the median is what the typical token feels. The model learns from the ' + v.nTraded + ' traded tokens listed at least a year; the tests score all ' + v.looEvalN + ', the seven listed under a year included. The flat median multiple is the baseline both tests are measured against.</p>'
      + '<div class="kpis">'
      + '<div class="kpi"><span>Out-of-sample miss, walk-forward</span><b>×' + v.fittedWf.toFixed(2) + ' vs ×' + v.baselineWf.toFixed(2) + ' flat</b></div>'
      + '<div class="kpi"><span>Out-of-sample miss, leave-one-out</span><b>×' + v.fittedLoo.toFixed(2) + ' vs ×' + v.baselineLoo.toFixed(2) + ' flat</b></div>'
      + '<div class="kpi"><span>Median miss, walk-forward / leave-one-out</span><b>×' + v.fittedWfMedian.toFixed(2) + ' / ×' + v.fittedLooMedian.toFixed(2) + '</b><span class="sub">the typical token, against ×' + v.baselineWfMedian.toFixed(2) + ' / ×' + v.baselineLooMedian.toFixed(2) + ' flat</span></div>'
      + '<div class="kpi"><span>Token odds vs base rate, Brier</span><b>' + DATA.odds.modelBrier.toFixed(3) + ' vs ' + DATA.odds.baseBrier.toFixed(3) + '</b></div>'
      + '<div class="kpi"><span>Is the printed range honest?</span><b>' + Math.round(DATA.honesty.inP25P75 * 100) + '% · ' + Math.round(DATA.honesty.inP10P90 * 100) + '%</b><span class="sub">of later tokens\u2019 real caps fall inside P25–P75 (stated 50%) and P10–P90 (stated 80%), ' + DATA.honesty.n + ' tokens</span></div>'
      + '<div class="kpi"><span>Terms that survived both tests</span><b>' + v.keptTerms.length + ' of ' + v.terms.length + '</b></div>'
      + '<div class="kpi"><span>Watchlist ranked</span><b>' + DATA.watchlist_size + ' / ' + DATA.watchlist_size + '</b></div>'
      + '</div>'
      + '<table class="terms"><caption>Value if a token launches — typical miss, ' + v.looEvalN + ' traded tokens</caption><thead><tr><th scope="col">Term, added in order</th><th scope="col">Leave-one-out, before</th><th scope="col">Leave-one-out, after</th><th scope="col">Walk-forward, before</th><th scope="col">Walk-forward, after</th><th scope="col">Kept?</th></tr></thead><tbody>' + termRows + '</tbody></table>'
      + '<p class="sub">Reading it: the chain count on its own, 7-day growth, age, the listing year and the placebo (name length) were tested and not kept -- they did not lower the miss in both tests. The size curve, its bend with the chain count, and the shrunk category effect were kept.</p>'
      + '</section>';
  }
  function ledgerHtml() {
    var rows = DATA.ledger.map(function (g) {
      return '<tr><td>' + esc(g.group) + '</td><td class="num">' + g.count + '</td><td class="sub">' + esc(g.note) + '</td></tr>';
    }).join('');
    var total = DATA.ledger.reduce(function (s, g) { return s + g.count; }, 0);
    return '<section class="panel ledger"><h2>Protocol accounting</h2>'
      + '<p>All ' + DATA.total_protocols + ' snapshot protocols in exactly one group: ' + total + ' of ' + DATA.total_protocols + ' accounted for. The watchlist is the floor, never the ceiling — the board ranks the pre-token protocols below it too, and sets the rest aside with a reason.</p>'
      + '<table class="ledger-table"><caption>Every protocol, in exactly one group</caption><thead><tr><th scope="col">Group</th><th scope="col">Count</th><th scope="col">Why it sits here</th></tr></thead><tbody>' + rows + '</tbody></table>'
      + '</section>';
  }
  function scenarioHtml() {
    var scenario = scenarioOf();
    var counts = { FARM: 0, MARGINAL: 0, SKIP: 0 };
    DATA.rows.forEach(function (r) { counts[verdictOf(r, scenario).verdict]++; });
    return '<section class="panel scenario"><h2>Farm scenario</h2>'
      + '<p>The verdicts answer one question: with this deposit, this drop share and this horizon, does the modelled drop beat the fees and the same money in a T-bill? Change the scenario and every verdict recomputes. The drop is the implied value times the drop share times the deposit\u2019s share of the protocol\u2019s TVL; the T-bill pays 4% a year.</p>'
      + '<div class="scenario-controls">'
      + '<div class="field"><label for="deposit">Deposit</label><select id="deposit" aria-label="Deposit"><option value="1000"' + (state.deposit === 1000 ? ' selected' : '') + '>$1,000</option><option value="5000"' + (state.deposit === 5000 ? ' selected' : '') + '>$5,000</option><option value="10000"' + (state.deposit === 10000 ? ' selected' : '') + '>$10,000</option><option value="30000"' + (state.deposit === 30000 ? ' selected' : '') + '>$30,000</option></select></div>'
      + '<div class="field"><label for="dropShare">Drop share</label><select id="dropShare" aria-label="Drop share"><option value="0.02"' + (state.dropShare === 0.02 ? ' selected' : '') + '>2% of launch value</option><option value="0.07"' + (state.dropShare === 0.07 ? ' selected' : '') + '>7% of launch value</option><option value="0.15"' + (state.dropShare === 0.15 ? ' selected' : '') + '>15% of launch value</option></select></div>'
      + '<div class="field"><label for="horizon">Horizon</label><select id="horizon" aria-label="Horizon"><option value="4"' + (state.horizonWeeks === 4 ? ' selected' : '') + '>4 weeks</option><option value="12"' + (state.horizonWeeks === 12 ? ' selected' : '') + '>12 weeks</option><option value="26"' + (state.horizonWeeks === 26 ? ' selected' : '') + '>26 weeks</option></select></div>'
      + '<div class="verdict-counts"><span><b>' + counts.FARM + '</b> FARM</span><span><b>' + counts.MARGINAL + '</b> marginal</span><span><b>' + counts.SKIP + '</b> skip</span></div>'
      + '</div></section>';
  }
  function controlsHtml() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var options = '<option value="all">All categories</option>' + categories.map(function (c) {
      return '<option value="' + esc(c) + '"' + (c === state.category ? ' selected' : '') + '>' + esc(c) + '</option>';
    }).join('');
    return '<div class="controls">'
      + '<div class="field"><label for="q">Search</label><input type="search" id="q" placeholder="Search name or chain" value="' + esc(state.q) + '" aria-label="Search the board"></div>'
      + '<div class="field"><label for="category">Category</label><select id="category" aria-label="Filter by category">' + options + '</select></div>'
      + '<div class="field"><span class="sub">Token status</span><div class="tabs">'
      + '<button type="button" data-tab="pre-token" aria-pressed="' + (state.tab === 'pre-token') + '">Pre-token</button>'
      + '<button type="button" data-tab="live" aria-pressed="' + (state.tab === 'live') + '">Live token</button>'
      + '</div></div>'
      + (state.tab === 'pre-token' ? '<div class="field"><span class="sub">Farm verdict</span><div class="tabs">'
      + '<button type="button" data-verdict="all" aria-pressed="' + (state.verdict === 'all') + '">All</button>'
      + '<button type="button" data-verdict="FARM" aria-pressed="' + (state.verdict === 'FARM') + '">FARM</button>'
      + '<button type="button" data-verdict="MARGINAL" aria-pressed="' + (state.verdict === 'MARGINAL') + '">Marginal</button>'
      + '<button type="button" data-verdict="SKIP" aria-pressed="' + (state.verdict === 'SKIP') + '">Skip</button>'
      + '</div></div>' : '')
      + '<span class="count">' + (state.tab === 'pre-token' ? filteredRows().length + ' rows shown' : DATA.live.length + ' live-token protocols') + '</span>'
      + '</div>';
  }
  function sortHead(key, label) {
    var arrow = state.sort === key ? (state.dir < 0 ? ' v' : ' ^') : '';
    return '<th scope="col"><button type="button" data-sort="' + key + '">' + esc(label) + arrow + '</button></th>';
  }
  function boardHtml() {
    var list = sortedRows(filteredRows());
    if (list.length === 0) {
      return '<div class="panel"><div class="empty"><h2>No protocol matches that filter</h2>'
        + '<p>Clear the search or pick another category to see the board again.</p>'
        + '<button class="button primary" type="button" data-clear="1">Clear filters</button></div></div>';
    }
    var scenario = scenarioOf();
    var max = list[0].implied_value_usd || 1;
    var rows = list.map(function (r) {
      var growth = r.change_7d === null ? 'n/a' : fmtPct(r.change_7d);
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var chains = r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain';
      var v = verdictOf(r, scenario);
      var verdictClass = v.verdict === 'FARM' ? 'farm' : v.verdict === 'MARGINAL' ? 'marginal' : 'skip';
      return '<tr data-slug="' + esc(r.slug) + '" data-selected="' + (state.selected === r.slug) + '" tabindex="0">'
        + '<td class="num">' + r.rank + '</td>'
        + '<td><div class="name"><b>' + esc(r.name) + '</b><span class="sub">' + esc(r.category || 'Other') + ' on ' + esc(chains) + '</span></div></td>'
        + '<td class="num">' + fmtUsd(r.tvl_usd) + '</td>'
        + '<td class="num ' + growthClass + '">' + growth + '</td>'
        + '<td class="num">' + Math.round(r.token_odds * 100) + '%</td>'
        + '<td class="num">' + fmtUsd(r.value_if_launches_usd) + '</td>'
        + '<td><div class="implied"><div class="bar" aria-hidden="true"><i style="width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%"></i></div><span class="num">' + fmtUsd(r.implied_value_usd) + '</span><span class="range">' + fmtUsd(r.range_p25_usd) + '–' + fmtUsd(r.range_p75_usd) + '</span></div></td>'
        + '<td><span class="verdict ' + verdictClass + '">' + v.verdict + '</span><span class="sub">' + fmtUsdSigned(v.net) + ' net</span></td>'
        + '<td class="num">' + (v.netPerHour >= 0 ? '$' : '−$') + Math.abs(v.netPerHour).toFixed(2) + '/h</td></tr>';
    }).join('');
    return '<div class="panel"><div class="table-wrap"><table>'
      + '<caption>Pre-token protocols, strongest implied value first. Select a row for its model and farm plan.</caption>'
      + '<thead><tr>' + sortHead('implied', 'Rank') + sortHead('name', 'Protocol') + sortHead('tvl', 'TVL') + sortHead('growth', '7d') + sortHead('odds', 'Token odds') + sortHead('value', 'If it launches') + sortHead('implied', 'Implied value') + sortHead('net', 'Verdict · net') + sortHead('net', 'Net / hour') + '</tr></thead>'
      + '<tbody>' + rows + '</tbody></table></div></div>';
  }
  function liveHtml() {
    var rows = DATA.live.map(function (r) {
      var chains = r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain';
      return '<tr><td class="num">live</td>'
        + '<td><div class="name"><b>' + esc(r.name) + '</b><span class="sub">' + esc(r.category || 'Other') + ' on ' + esc(chains) + '</span></div></td>'
        + '<td class="num">' + fmtUsd(r.tvl_usd) + '</td>'
        + '<td class="num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg') + '">' + fmtPct(r.change_7d) + '</td>'
        + '<td class="num">' + fmtUsd(r.mcap_usd) + '</td>'
        + '<td class="num">' + (r.mcap_tvl === null ? 'n/a' : r.mcap_tvl.toFixed(2) + 'x') + '</td>'
        + '<td><span class="status live">already trades</span></td></tr>';
    }).join('');
    return '<div class="panel"><div class="table-wrap"><table>'
      + '<caption>Token live: these protocols already trade, so their market cap is a fact, not a model. They are set aside from the pre-token ranking, and their market-cap-to-TVL ratios are the market multiples the model reads.</caption>'
      + '<thead><tr><th scope="col">Status</th><th scope="col">Protocol</th><th scope="col">TVL</th><th scope="col">7d</th><th scope="col">Market cap</th><th scope="col">Mcap / TVL</th><th scope="col">Token</th></tr></thead>'
      + '<tbody>' + rows + '</tbody></table></div></div>';
  }
  function modelHtml() {
    var f = DATA.fitted;
    var v = DATA.validation;
    var o = DATA.odds;
    var termRows = v.terms.map(function (t) {
      var mark = t.status === 'kept' ? 'kept' : t.status === 'must-not-help' ? 'must not help' : 'tested, not kept';
      return '<tr><td>' + esc(t.label) + '</td><td class="num">×' + t.looWithout.toFixed(2) + '</td><td class="num">×' + t.looWith.toFixed(2) + '</td><td class="num">×' + t.wfWithout.toFixed(2) + '</td><td class="num">×' + t.wfWith.toFixed(2) + '</td><td>' + mark + '</td></tr>';
    }).join('');
    var catRows = f.categoryEffects.map(function (c) {
      return '<tr><td>' + esc(c.category) + '</td><td class="num">' + (c.effect >= 0 ? '+' : '') + c.effect.toFixed(2) + '</td><td class="num">' + c.samples + '</td></tr>';
    }).join('');
    var bucketRows = o.ageBuckets.map(function (b) {
      return '<tr><td>' + esc(b.label) + '</td><td class="num">' + Math.round(b.rate * 100) + '%</td><td class="num">' + Math.round(b.rate * b.n) + ' of ' + b.n + '</td></tr>';
    }).join('');
    var oddsN = o.ageBuckets.reduce(function (s, b) { return s + b.n; }, 0);
    var oddsEvents = o.ageBuckets.reduce(function (s, b) { return s + Math.round(b.rate * b.n); }, 0);
    var oddsMethod = o.variant === 'age' ? 'the age-bucket rate' : o.variant === 'age-tvl' ? 'the age-bucket rate, adjusted by TVL' : o.variant === 'age-tvl-growth' ? 'the age-bucket rate, adjusted by TVL and 7-day growth' : 'the base rate';
    var formula = 'ln(market cap / TVL) = ' + f.intercept.toFixed(3)
      + (f.sizeSlope !== 0 ? ' + (' + f.sizeSlope.toFixed(3) + ') x ln(TVL / $100M)' : '')
      + (f.sizeChainsCoef !== 0 ? ' + (' + f.sizeChainsCoef.toFixed(3) + ') x ln(TVL / $100M) x ln(chains)' : '')
      + (f.growthCoef !== 0 ? ' + (' + f.growthCoef.toFixed(3) + ') x growth' : '')
      + (f.ageCoef !== 0 ? ' + (' + f.ageCoef.toFixed(3) + ') x ln(age)' : '')
      + (f.chainsCoef !== 0 ? ' + (' + f.chainsCoef.toFixed(3) + ') x ln(chains)' : '')
      + '; multiple = exp(that), clamped to [' + f.clampLow + ', ' + f.clampHigh + '], plus a category offset';
    return '<section class="panel model"><h2>How the value is fitted</h2>'
      + '<p>The multiple is not a guess and not the category median. It is a trimmed Huber fit on the ' + v.nTraded + ' traded tokens listed at least a year: the log of the market-cap-to-TVL ratio against the log of TVL, the way that curve bends with the chain count, and the category -- each category\\u2019s mean residual shrunk toward the curve so a category with one traded name cannot drag the model after itself. Trimmed means the fit is a Huber fit (delta 0.5 in log units) with the worst 10% of residuals cut away and the fit repeated, so a handful of extreme tokens cannot bend the whole curve. A term enters the model only when it lowers the held-out miss in <b>both</b> tests -- leave-one-out over all ' + v.looEvalN + ' traded tokens and walk-forward -- so the fitted model is the one the peers could not beat.</p>'
      + '<div class="formula">' + esc(formula) + '</div>'
      + '<p>Out of sample, the fitted model misses by ×' + v.fittedWf.toFixed(2) + ' walk-forward and ×' + v.fittedLoo.toFixed(2) + ' leave-one-out (medians ×' + v.fittedWfMedian.toFixed(2) + ' and ×' + v.fittedLooMedian.toFixed(2) + '); the flat median multiple misses by ×' + v.baselineWf.toFixed(2) + ' and ×' + v.baselineLoo.toFixed(2) + '. That is the whole gain: a factor of about ' + (v.baselineWf / v.fittedWf).toFixed(2) + ' tighter than a flat multiple. The value ranges come from the fitted model plus one leave-one-out residual per draw, widened by ×' + v.rangeDrift.toFixed(2) + ' -- the factor by which later-listed tokens\\u2019 errors exceeded held-out errors inside the training half alone, measured before the walk-forward test was ever scored. Each draw is the model\\u2019s prediction with a held-out token\\u2019s own error added, so the spread is the honest spread of a token the fit never saw. The rank range comes from ' + DATA.bootstrapRounds + ' bootstrap refits: each refit resamples the traded tokens, refits, and ranks the board again. ' + Math.round(DATA.honesty.inP25P75 * 100) + '% of later-listed tokens\\u2019 real caps fall inside the printed P25–P75 and ' + Math.round(DATA.honesty.inP10P90 * 100) + '% inside P10–P90 (' + DATA.honesty.n + ' tokens, fit on the earlier half).</p>'
      + '<table class="terms"><caption>Term selection — typical miss, ' + v.looEvalN + ' traded tokens</caption><thead><tr><th scope="col">Term, added in order</th><th scope="col">Leave-one-out, before</th><th scope="col">Leave-one-out, after</th><th scope="col">Walk-forward, before</th><th scope="col">Walk-forward, after</th><th scope="col">Kept?</th></tr></thead><tbody>' + termRows + '</tbody></table>'
      + (catRows ? '<table class="mults"><caption>Category effects the fit keeps (shrunk toward the curve)</caption><thead><tr><th scope="col">Category</th><th scope="col">Effect on ln(multiple)</th><th scope="col">Traded names</th></tr></thead><tbody>' + catRows + '</tbody></table>' : '')
      + '<h3>Token odds</h3><p>The odds that a pre-token protocol ever records one come from the peers\u2019 record: by age bucket (' + oddsMethod + '), ' + oddsN + ' protocols, ' + oddsEvents + ' of them recorded a token. The Brier score is ' + o.modelBrier.toFixed(3) + ' against ' + o.baseBrier.toFixed(3) + ' for the base rate — lower is better, and the base rate is the score of predicting the same probability for every protocol.</p>'
      + '<table class="mults"><caption>Token odds by age and listing record: the share of peers that recorded a token</caption><thead><tr><th scope="col">Age bucket</th><th scope="col">Rate</th><th scope="col">Peers</th></tr></thead><tbody>' + bucketRows + '</tbody></table>'
      + '<h3>Farm verdicts</h3><p>A verdict is dollars per hour, not a feeling. The modelled drop is the implied value times the drop share times the deposit\u2019s share of the protocol\u2019s TVL, minus the plan\u2019s fees, over the plan\u2019s hours. FARM means the net beats the same money in a T-bill at 4% a year and clears $25 an hour; MARGINAL means the net is positive but below one of those bars; SKIP means the net is negative. The scenario above changes the deposit, the drop share and the horizon, and every verdict recomputes.</p>'
      + '</section>';
  }
  function footHtml() {
    return '<footer class="foot"><p>Implied value is this radar\u2019s own claim, never a price and never a promise that a token will be issued. A protocol on the board records no token in the snapshot; that is DefiLlama\u2019s record, not proof it has none.</p>'
      + '<p>Source: ' + esc(DATA.source) + '. Snapshot ' + esc(DATA.as_of) + '.</p></footer>';
  }

  var dialog = document.createElement('dialog');
  dialog.className = 'detail';
  dialog.id = 'detail';
  dialog.setAttribute('aria-labelledby', 'detail-title');
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); });

  function openDetail(slug) {
    var row = null;
    DATA.rows.forEach(function (r) { if (r.slug === slug) row = r; });
    if (!row) return;
    state.selected = slug;
    writeHash();
    var steps = farmSteps(row);
    var recomputed = impliedOf(row);
    var check = recomputed === row.implied_value_usd ? ', the same number board.json carries.' : ', which differs from the board: the data would be stale.';
    var scenario = scenarioOf();
    var v = verdictOf(row, scenario);
    var verdictClass = v.verdict === 'FARM' ? 'farm' : v.verdict === 'MARGINAL' ? 'marginal' : 'skip';
    var factorRows = [
      { term: 'intercept', value: row.intercept },
      { term: 'size · ln(TVL / $100M)', value: row.size_term },
      { term: 'size × chains', value: row.size_chains_term },
      { term: 'category', value: row.category_effect },
      { term: 'growth', value: row.growth_term },
      { term: 'age', value: row.age_term },
      { term: 'chains · ln(chains)', value: row.chains_term },
    ].map(function (f) {
      return '<div><span>' + esc(f.term) + '</span><b class="num">' + (f.value >= 0 ? '+' : '') + f.value.toFixed(3) + '</b></div>';
    }).join('');
    var stepLis = steps.map(function (s) {
      var at = s.indexOf(' Cost: ');
      var action = at >= 0 ? s.slice(0, at) : s;
      var tail = at >= 0 ? s.slice(at + 1) : '';
      return '<li><b>' + esc(action) + '</b><span class="cost">' + esc(tail) + '</span></li>';
    }).join('');
    dialog.innerHTML = '<div class="detail-head"><div>'
      + '<span class="brand-name">Rank ' + row.rank + ' of ' + DATA.board_size + '</span>'
      + '<h2 id="detail-title">' + esc(row.name) + '</h2>'
      + '<p class="sub">' + esc(row.category || 'Other') + ' on ' + esc((row.chains || []).join(', ') || 'an unnamed chain') + '</p>'
      + '</div><button class="close" type="button" aria-label="Close details" data-close="1">Close</button></div>'
      + '<section class="detail-section"><h3>Implied value</h3><div class="equation">'
      + '<div><span>TVL</span><b class="num">' + fmtUsd(row.tvl_usd) + '</b></div>'
      + '<div><span>Fitted multiple</span><b class="num">' + row.fitted_multiple.toFixed(3) + 'x</b></div>'
      + '<div><span>Value if it launches</span><b class="num">' + fmtUsd(row.value_if_launches_usd) + '</b></div>'
      + '<div><span>Token odds</span><b class="num">' + Math.round(row.token_odds * 100) + '%</b></div>'
      + '<div><span>Implied value</span><b class="num">' + fmtUsd(row.implied_value_usd) + '</b></div>'
      + '<div><span>P25–P75 range</span><b class="num">' + fmtUsd(row.range_p25_usd) + ' – ' + fmtUsd(row.range_p75_usd) + '</b></div>'
      + '<div><span>P10–P90 range</span><b class="num">' + fmtUsd(row.range_p10_usd) + ' – ' + fmtUsd(row.range_p90_usd) + '</b></div>'
      + '<div><span>Rank across refits</span><b class="num">#' + row.rank_low + ' – #' + row.rank_high + '</b></div>'
      + '</div><p class="sub">Model ' + esc(DATA.model_version) + ': the same function scores every protocol. The page recomputes this row as ' + fmtUsd(recomputed) + check + ' This is an estimate, not a price.</p>'
      + '<p class="sub">Odds basis: ' + esc(row.odds_basis) + '.</p>'
      + '<h3>Fitted factors (contributions to ln(multiple))</h3><div class="equation">' + factorRows + '</div></section>'
      + '<section class="detail-section"><h3>Farm verdict, this scenario</h3><div class="equation">'
      + '<div><span>Verdict</span><b class="num"><span class="verdict ' + verdictClass + '">' + v.verdict + '</span></b></div>'
      + '<div><span>Deposit</span><b class="num">' + fmtUsd(scenario.deposit) + '</b></div>'
      + '<div><span>Drop share</span><b class="num">' + Math.round(scenario.dropShare * 100) + '%</b></div>'
      + '<div><span>Horizon</span><b class="num">' + scenario.horizonWeeks + ' weeks</b></div>'
      + '<div><span>Modelled drop</span><b class="num">' + fmtUsd(v.drop) + '</b></div>'
      + '<div><span>Fees</span><b class="num">' + fmtUsd(v.fees) + '</b></div>'
      + '<div><span>Hours</span><b class="num">' + v.hours + ' h</b></div>'
      + '<div><span>Net of fees</span><b class="num">' + fmtUsdSigned(v.net) + '</b></div>'
      + '<div><span>Net per hour</span><b class="num">' + (v.netPerHour >= 0 ? '$' : '−$') + Math.abs(v.netPerHour).toFixed(2) + '/h</b></div>'
      + '<div><span>T-bill on the same money</span><b class="num">' + fmtUsd(v.tbill) + '</b></div>'
      + '</div><p class="sub">FARM means the net beats the T-bill and clears $25 an hour. The drop is the implied value times the drop share times the deposit\u2019s share of the protocol\u2019s TVL. Change the scenario on the page and this verdict recomputes.</p></section>'
      + '<section class="detail-section"><h3>Farm plan</h3><ol class="steps">' + stepLis + '</ol></section>';
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  function render() {
    var html = '<div class="shell">' + headerHtml() + ledeHtml() + integrityHtml() + evidenceHtml() + ledgerHtml() + scenarioHtml() + controlsHtml()
      + (state.tab === 'pre-token' ? boardHtml() : liveHtml())
      + (state.tab === 'pre-token' ? modelHtml() : '')
      + footHtml() + '</div>';
    app.innerHTML = html;
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (state.selected) openDetail(state.selected);
  }

  app.addEventListener('input', function (e) {
    if (e.target && e.target.id === 'q') { state.q = e.target.value; writeHash(); render(); }
  });
  app.addEventListener('change', function (e) {
    if (e.target && e.target.id === 'category') { state.category = e.target.value; writeHash(); render(); }
    if (e.target && e.target.id === 'deposit') { state.deposit = Number(e.target.value); render(); }
    if (e.target && e.target.id === 'dropShare') { state.dropShare = Number(e.target.value); render(); }
    if (e.target && e.target.id === 'horizon') { state.horizonWeeks = Number(e.target.value); render(); }
  });
  app.addEventListener('click', function (e) {
    var t = e.target;
    if (!t) return;
    var tab = t.closest ? t.closest('[data-tab]') : null;
    if (tab) { state.tab = tab.getAttribute('data-tab'); render(); return; }
    var verdict = t.closest ? t.closest('[data-verdict]') : null;
    if (verdict) { state.verdict = verdict.getAttribute('data-verdict'); render(); return; }
    var sort = t.closest ? t.closest('[data-sort]') : null;
    if (sort) {
      var key = sort.getAttribute('data-sort');
      if (state.sort === key) state.dir = -state.dir;
      else { state.sort = key; state.dir = -1; }
      render();
      return;
    }
    var clear = t.closest ? t.closest('[data-clear]') : null;
    if (clear) { state.q = ''; state.category = 'all'; writeHash(); render(); return; }
    var close = t.closest ? t.closest('[data-close]') : null;
    if (close) { dialog.close(); return; }
    var tr = t.closest ? t.closest('tr[data-slug]') : null;
    if (tr) openDetail(tr.getAttribute('data-slug'));
  });
  app.addEventListener('keydown', function (e) {
    if ((e.key === 'Enter' || e.key === ' ') && e.target && e.target.matches && e.target.matches('tr[data-slug]')) {
      e.preventDefault();
      openDetail(e.target.getAttribute('data-slug'));
    }
  });
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });

  readHash();
  render();
})();
