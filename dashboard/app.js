// Token Radar's dashboard. It reads window.RADAR (written beside dashboard/ by
// main.ts) and renders the ranked board, a filterable table, a per-protocol
// detail dialog with the model's own inputs and the protocol's farm plan, and
// the live-token protocols set aside from the ranking. No network: every byte
// it shows is in data.js. The page recomputes each row from the snapshot
// figures and checks the number board.json carries, so the page's code and the
// board's data are visibly the same arithmetic; the farm plan is the same
// derivation main.ts writes to board.json, from category, chains, TVL and age.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', tab: 'pre-token', sort: 'implied', dir: -1, selected: null };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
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
  // factors and checks the number board.json carries.
  function impliedOf(row, model) {
    var growth = Math.min(model.growth_cap, Math.max(model.growth_floor, row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d));
    var growthMult = 1 + (growth / 100) * model.growth_weight;
    var age = row.age_days === null || row.age_days === undefined ? null : row.age_days;
    var ageMult = age === null ? model.unknown_age_mult : model.age_floor + (Math.min(Math.max(age, 0), model.age_days) / model.age_days) * model.age_span;
    var chainMult = 1 + model.chain_step * Math.min((row.chains || []).length, model.chain_cap);
    var sparkMult = age !== null && age !== undefined && age < model.spark_age_days && (row.change_7d || 0) > model.spark_growth_pct ? model.spark_mult : 1;
    return Math.max(1, Math.round(row.tvl_usd * row.market_multiple * growthMult * ageMult * chainMult * sparkMult));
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
    steps.push({ text: "Open the protocol's own points or rewards page from its own site and check the wallet's standing; claim only from a link that page publishes.", cost: 'no fee to check, and never pay to claim', time: '10 minutes' });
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
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sortedRows(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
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
    return '<section class="lede"><div>'
      + '<h1>' + DATA.watchlist_size + ' watchlist protocols, ranked by implied value</h1>'
      + '<p>The watchlist is the floor: every protocol with at least $' + Math.round(DATA.floor_usd / 1e6) + 'M of TVL and no token on record. The early radar adds ' + DATA.early_size + ' pre-token protocols below that floor, every rankable one the snapshot carries. Implied value is a model, not a promise.</p>'
      + '</div><div class="facts">'
      + '<div class="fact"><span>Watchlist covered</span><b>' + DATA.watchlist_size + ' / ' + DATA.watchlist_size + '</b></div>'
      + '<div class="fact"><span>Pre-token rows scored</span><b>' + DATA.board_size + '</b></div>'
      + '<div class="fact"><span>Early rows below the floor</span><b>' + DATA.early_size + '</b></div>'
      + '<div class="fact"><span>Live-token protocols set aside</span><b>' + DATA.live_size + '</b></div>'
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
    var max = list[0].implied_value_usd || 1;
    var rows = list.map(function (r) {
      var growth = r.change_7d === null ? 'n/a' : fmtPct(r.change_7d);
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var chains = r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain';
      return '<tr data-slug="' + esc(r.slug) + '" data-selected="' + (state.selected === r.slug) + '" tabindex="0">'
        + '<td class="num">' + r.rank + '</td>'
        + '<td><div class="name"><b>' + esc(r.name) + '</b><span class="sub">' + esc(r.category || 'Other') + ' on ' + esc(chains) + '</span></div></td>'
        + '<td class="num">' + fmtUsd(r.tvl_usd) + '</td>'
        + '<td class="num ' + growthClass + '">' + growth + '</td>'
        + '<td class="num">' + fmtAge(r.age_days) + '</td>'
        + '<td><div class="implied"><div class="bar" aria-hidden="true"><i style="width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%"></i></div><span class="num">' + fmtUsd(r.implied_value_usd) + '</span></div></td>'
        + '<td><span class="status">no token</span></td></tr>';
    }).join('');
    return '<div class="panel"><div class="table-wrap"><table>'
      + '<caption>Pre-token protocols, strongest implied value first. Select a row for its model and farm plan.</caption>'
      + '<thead><tr>' + sortHead('implied', 'Rank') + sortHead('name', 'Protocol') + sortHead('tvl', 'TVL') + sortHead('growth', '7d') + sortHead('age', 'Age') + sortHead('implied', 'Implied value') + '<th scope="col">Token</th></tr></thead>'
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
    var m = DATA.model;
    var formula = 'implied = round( tvl_usd x market_multiple x (1 + clamp(change_7d, ' + m.growth_floor + ', ' + m.growth_cap + ') / 100 x ' + m.growth_weight + ') x (' + m.age_floor + ' + min(age_days, ' + m.age_days + ') / ' + m.age_days + ' x ' + m.age_span + ') x (1 + ' + m.chain_step + ' x min(chains, ' + m.chain_cap + ')) x spark )';
    var multRows = DATA.multiples.map(function (x) {
      return '<tr><td>' + esc(x.category) + '</td><td class="num">' + x.multiple.toFixed(3) + 'x</td><td class="num">' + x.samples + '</td></tr>';
    }).join('');
    return '<section class="panel model"><h2>How implied value is computed</h2>'
      + '<p>Every row is scored by one function of the snapshot figures. No protocol name is special-cased, and no row is hand-picked. The market multiple is read off the live market: the median market-cap-to-TVL ratio of the protocols in the same category whose token already trades, or the whole-market median of ' + DATA.market_multiple.toFixed(3) + 'x where a category has fewer than ' + m.min_category_samples + ' live names.</p>'
      + '<div class="formula">' + esc(formula) + '</div>'
      + '<p>TVL and seven-day growth come from the snapshot. Age is the time since the protocol was first listed, the best record of how long it has run with no token; an unlisted age uses a ' + m.unknown_age_mult + 'x factor. A young protocol growing fast earns a ' + m.spark_mult + 'x spark when it is under ' + m.spark_age_days + ' days old and growing over ' + m.spark_growth_pct + '%. The early radar is every rankable pre-token protocol below the watchlist floor, and the live-token protocols are set aside with their market caps shown.</p>'
      + '<table class="mults"><caption>Market multiples by category, read from the snapshot</caption><thead><tr><th scope="col">Category</th><th scope="col">Multiple</th><th scope="col">Live names</th></tr></thead><tbody>' + multRows + '</tbody></table>'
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
    var recomputed = impliedOf(row, DATA.model);
    var check = recomputed === row.implied_value_usd ? ', the same number board.json carries.' : ', which differs from the board: the data would be stale.';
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
      + '<div><span>Seven-day growth</span><b class="num">' + fmtPct(row.change_7d) + '</b></div>'
      + '<div><span>Age with no token</span><b class="num">' + fmtAge(row.age_days) + '</b></div>'
      + '<div><span>Market multiple</span><b class="num">' + row.market_multiple.toFixed(3) + 'x</b></div>'
      + '<div><span>Growth multiplier</span><b class="num">' + row.growth_multiplier.toFixed(4) + '</b></div>'
      + '<div><span>Age multiplier</span><b class="num">' + row.age_multiplier.toFixed(4) + '</b></div>'
      + '<div><span>Chain multiplier</span><b class="num">' + row.chain_multiplier.toFixed(4) + '</b></div>'
      + '<div><span>Spark multiplier</span><b class="num">' + row.spark_multiplier.toFixed(4) + '</b></div>'
      + '<div><span>Implied value</span><b class="num">' + fmtUsd(row.implied_value_usd) + '</b></div>'
      + '</div><p class="sub">Model ' + esc(DATA.model_version) + ': the same function scores every protocol. The page recomputes this row as ' + fmtUsd(recomputed) + check + ' This is an estimate, not a price.</p></section>'
      + '<section class="detail-section"><h3>Farm plan</h3><ol class="steps">' + stepLis + '</ol></section>';
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  function render() {
    var html = '<div class="shell">' + headerHtml() + ledeHtml() + controlsHtml()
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
  });
  app.addEventListener('click', function (e) {
    var t = e.target;
    if (!t) return;
    var tab = t.closest ? t.closest('[data-tab]') : null;
    if (tab) { state.tab = tab.getAttribute('data-tab'); render(); return; }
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
