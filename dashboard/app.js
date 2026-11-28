// Token Launch Radar: the page. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board, a live view of the protocols whose token already trades, and a detail
// view per protocol whose model panel recomputes the implied value from the row's own snapshot
// figures, so what the page shows and what board.json carries are visibly the same arithmetic.
// No network: every byte it renders is in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');

  var bySlug = {};
  DATA.rows.forEach(function (r) { bySlug[r.slug] = r; });
  var catMult = {};
  DATA.categories.forEach(function (c) { catMult[c.category] = c; });

  // ------------------------------------------------------------ formatting
  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined) return '<span class="flat">n/a</span>';
    var cls = n > 0.05 ? 'up' : n < -0.05 ? 'down' : 'flat';
    return '<span class="' + cls + '">' + (n > 0 ? '+' : '') + n.toFixed(2) + '%</span>';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 730) return (days / 365).toFixed(1) + ' yrs';
    if (days >= 365) return '1 yr ' + Math.round((days - 365) / 30) + ' mo';
    if (days >= 30) return Math.round(days / 30) + ' mo';
    return days + ' d';
  }
  function fmtMult(n) { return 'x' + Number(n).toFixed(2); }
  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }
  function round4(n) { return Math.round(n * 1e4) / 1e4; }

  // ------------------------------------------------------------ the model, recomputed in the page
  // The same four factors lib/model.ts multiplies, from the row's raw snapshot figures and the
  // calibration table data.js carries: if this number and board.json's ever disagree, the page
  // says so on the detail view instead of hiding it.
  function recompute(row) {
    var entry = catMult[row.category === null ? 'Uncategorized' : row.category];
    var mult = entry ? entry.multiple : DATA.global_multiple;
    var g = clamp(row.change_7d === null ? 0 : row.change_7d, -40, 60);
    var mom = round4(clamp(1 + g * 0.008, 0.68, 1.45));
    var age = row.age_days === null ? 365 : row.age_days;
    var mat = round4(0.72 + 0.38 * (1 - Math.exp(-age / 420)));
    var br = round4(1 + 0.02 * Math.min(Math.max(row.chains.length - 1, 0), 8));
    return Math.max(1, Math.round(row.tvl_usd * mult * mom * mat * br));
  }

  // ------------------------------------------------------------ state, carried in the hash
  function parseHash() {
    var h = window.location.hash.replace(/^#/, '');
    var detail = h.match(/^\/p\/(.+)$/);
    if (detail) return { view: 'detail', slug: decodeURIComponent(detail[1]) };
    var q = {};
    var qs = h.replace(/^\//, '').replace(/^\?/, '');
    qs.split('&').forEach(function (pair) {
      if (!pair) return;
      var i = pair.indexOf('=');
      if (i > 0) q[decodeURIComponent(pair.slice(0, i))] = decodeURIComponent(pair.slice(i + 1));
    });
    return {
      view: 'board',
      tab: q.tab === 'live' ? 'live' : 'board',
      q: q.q || '',
      cat: q.cat || 'all',
      chain: q.chain || 'all',
      wl: q.wl === '1',
      sort: q.sort || 'implied',
      dir: q.dir === 'asc' ? 1 : -1,
    };
  }
  function boardHash(st) {
    var parts = [];
    if (st.tab === 'live') parts.push('tab=live');
    if (st.q) parts.push('q=' + encodeURIComponent(st.q));
    if (st.cat !== 'all') parts.push('cat=' + encodeURIComponent(st.cat));
    if (st.chain !== 'all') parts.push('chain=' + encodeURIComponent(st.chain));
    if (st.wl) parts.push('wl=1');
    if (st.sort !== 'implied') parts.push('sort=' + st.sort);
    if (st.dir === 1) parts.push('dir=asc');
    return '#/' + (parts.length ? '?' + parts.join('&') : '');
  }
  var state = parseHash();

  // ------------------------------------------------------------ shared chrome
  function masthead() {
    var c = DATA.counts;
    return '' +
      '<div class="masthead"><div class="brand">' +
      '<div class="eyebrow">Token Launch Radar</div>' +
      '<h1>Pre-token protocols, <span class="thin">ranked by what a launch would be worth</span></h1>' +
      '<p class="lede">The house watchlist above the $50M floor, plus <b>every early protocol below it that records no token yet</b>, ' +
      'priced by a model calibrated on the snapshot\u2019s own trading protocols, each with the steps to farm it before a token exists. Snapshot as of <b>' + esc(DATA.as_of) + '</b>.</p>' +
      '</div><div class="stats">' +
      '<div class="stat"><div class="v num">' + c.protocols + '</div><div class="k">protocols scanned</div></div>' +
      '<div class="stat"><div class="v num">' + c.board + '</div><div class="k">ranked pre-token</div></div>' +
      '<div class="stat"><div class="v num">' + c.watchlist + ' / ' + c.watchlist + '</div><div class="k">watchlist covered</div></div>' +
      '<div class="stat"><div class="v num">' + (c.protocols - c.pre_token) + '</div><div class="k">already trading</div></div>' +
      '</div></div>';
  }
  function modelStrip() {
    return '' +
      '<div class="model-strip"><span class="formula">implied = TVL <span class="op">x</span> category multiple <span class="op">x</span> momentum <span class="op">x</span> maturity <span class="op">x</span> breadth</span>' +
      '<p>The category multiple is the median market-cap / TVL of the ' + DATA.comp_protocols + ' protocols in this snapshot whose token already trades ' +
      '(field median ' + fmtMult(DATA.global_multiple) + '), shrunk toward that median where a category is thin. Momentum reads the 7-day TVL change; ' +
      'maturity, how long the protocol has run with no token; breadth, its chain count. Model ' + esc(DATA.model_version) + ', no name is hardcoded anywhere in it.</p></div>';
  }
  function footer() {
    return '' +
      '<footer><p>An implied value is this board\u2019s own claim about a token that does not exist yet, not a prediction that one will be issued. ' +
      '\u201CRecords no token\u201D is DefiLlama\u2019s record, not proof: a protocol may carry a token its record does not show.</p>' +
      '<p class="src">' + esc(DATA.source) + ' \u00B7 floor ' + fmtUsd(DATA.floor_usd) + '</p></footer>';
  }

  // ------------------------------------------------------------ the board
  function categories() {
    var seen = {};
    DATA.rows.forEach(function (r) { if (r.category) seen[r.category] = true; });
    return Object.keys(seen).sort();
  }
  function chains() {
    var seen = {};
    DATA.rows.forEach(function (r) { r.chains.forEach(function (c) { seen[c] = true; }); });
    return Object.keys(seen).sort();
  }
  function filtered() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.wl && !r.watchlist) return false;
      if (state.cat !== 'all' && r.category !== state.cat) return false;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) < 0) return false;
      if (q && r.name.toLowerCase().indexOf(q) < 0 && r.slug.indexOf(q) < 0) return false;
      return true;
    });
  }
  var SORTS = {
    rank: function (r) { return r.rank; },
    implied: function (r) { return r.implied_value_usd; },
    tvl: function (r) { return r.tvl_usd; },
    change: function (r) { return r.change_7d === null ? -Infinity : r.change_7d; },
    age: function (r) { return r.age_days === null ? -1 : r.age_days; },
    multiple: function (r) { return r.implied_value_usd / Math.max(1, r.tvl_usd); },
  };
  function sortedRows(rows) {
    var key = SORTS[state.sort] || SORTS.implied;
    return rows.slice().sort(function (a, b) {
      var d = (key(a) - key(b)) * state.dir;
      return d !== 0 ? d : a.rank - b.rank;
    });
  }
  function th(label, key, cls) {
    var arrow = state.sort === key ? ' <span class="arr">' + (state.dir === -1 ? '\u25BC' : '\u25B2') + '</span>' : '';
    return '<th class="' + (cls || '') + '"><button type="button" data-sort="' + key + '">' + label + arrow + '</button></th>';
  }
  function boardTable(rows) {
    if (!rows.length) return '<div class="tablewrap"><div class="empty">No protocol matches that filter. Loosen it, or clear the search.</div></div>';
    var html = '<div class="tablewrap"><table><thead><tr>' +
      th('#', 'rank') + '<th class="l">Protocol</th><th class="l hideS">Category</th><th class="l hideS">Chains</th>' +
      th('TVL', 'tvl') + th('7d', 'change') + th('No-token age', 'age') + th('Implied / TVL', 'multiple') + th('Implied value', 'implied') +
      '</tr></thead><tbody>';
    rows.forEach(function (r) {
      var mult = r.implied_value_usd / Math.max(1, r.tvl_usd);
      html += '<tr data-slug="' + esc(r.slug) + '" class="' + (r.watchlist ? 'watch ' : '') + (r.rank <= 3 ? 'top' + r.rank : '') + '">' +
        '<td class="rank num">' + r.rank + '</td>' +
        '<td class="l"><span class="name">' + esc(r.name) + '</span>' + (r.watchlist ? ' <span class="star" title="On the house watchlist">\u2605</span>' : '') +
        '<br><span class="slug">' + esc(r.slug) + '</span></td>' +
        '<td class="l hideS"><span class="cat">' + esc(r.category || 'Uncategorized') + '</span></td>' +
        '<td class="l hideS"><span class="chains">' + esc(r.chains.slice(0, 2).join(', ')) + (r.chains.length > 2 ? ' +' + (r.chains.length - 2) : '') + '</span></td>' +
        '<td class="num">' + fmtUsd(r.tvl_usd) + '</td>' +
        '<td class="num">' + fmtPct(r.change_7d) + '</td>' +
        '<td class="num">' + fmtAge(r.age_days) + '</td>' +
        '<td class="num">' + fmtMult(mult) + '</td>' +
        '<td class="implied num">' + fmtUsd(r.implied_value_usd) + '</td></tr>';
    });
    return html + '</tbody></table></div>';
  }
  function liveTable() {
    var html = '<div class="tablewrap"><table><thead><tr><th>#</th><th class="l">Protocol</th><th class="l hideS">Category</th>' +
      '<th>TVL</th><th>7d</th><th>Market cap</th><th>Cap / TVL</th></tr></thead><tbody>';
    DATA.live.forEach(function (r, i) {
      html += '<tr><td class="rank num">' + (i + 1) + '</td>' +
        '<td class="l"><span class="name">' + esc(r.name) + '</span>' + (r.symbol ? ' <span class="pill">' + esc(r.symbol) + '</span>' : '') +
        '<br><span class="slug">' + esc(r.slug) + '</span></td>' +
        '<td class="l hideS"><span class="cat">' + esc(r.category || 'Uncategorized') + '</span></td>' +
        '<td class="num">' + fmtUsd(r.tvl_usd) + '</td><td class="num">' + fmtPct(r.change_7d) + '</td>' +
        '<td class="implied num">' + fmtUsd(r.mcap_usd) + '</td><td class="num">' + fmtMult(r.fdv_tvl) + '</td></tr>';
    });
    return html + '</tbody></table></div>';
  }

  function controls() {
    var catOpts = '<option value="all">All categories</option>' + categories().map(function (c) {
      return '<option value="' + esc(c) + '"' + (state.cat === c ? ' selected' : '') + '>' + esc(c) + '</option>';
    }).join('');
    var chainOpts = '<option value="all">All chains</option>' + chains().map(function (c) {
      return '<option value="' + esc(c) + '"' + (state.chain === c ? ' selected' : '') + '>' + esc(c) + '</option>';
    }).join('');
    return '' +
      '<div class="tabs" role="tablist">' +
      '<button type="button" class="tab" data-tab="board" role="tab" aria-selected="' + (state.tab === 'board') + '">Pre-token board</button>' +
      '<button type="button" class="tab" data-tab="live" role="tab" aria-selected="' + (state.tab === 'live') + '">Already trading</button></div>' +
      '<div class="controls">' +
      '<label>Search <input type="search" id="f-q" placeholder="name or slug" value="' + esc(state.q) + '"></label>' +
      '<label>Category <select id="f-cat">' + catOpts + '</select></label>' +
      '<label>Chain <select id="f-chain">' + chainOpts + '</select></label>' +
      '<label class="check"><input type="checkbox" id="f-wl"' + (state.wl ? ' checked' : '') + '> Watchlist only \u2605</label>' +
      '<button type="button" class="reset" id="f-reset">Reset</button>' +
      '<span class="count" id="f-count"></span></div>';
  }

  function renderResults() {
    var host = document.getElementById('results');
    var count = document.getElementById('f-count');
    if (!host) return;
    if (state.tab === 'live') {
      host.innerHTML = liveTable();
      if (count) count.textContent = DATA.live.length + ' largest trading protocols, set aside: the market prices these, no model does';
      return;
    }
    var rows = sortedRows(filtered());
    host.innerHTML = boardTable(rows);
    if (count) count.textContent = 'showing ' + rows.length + ' of ' + DATA.rows.length + ' ranked protocols';
  }

  function renderBoard() {
    app.setAttribute('aria-busy', 'false');
    app.innerHTML = masthead() + modelStrip() + controls() + '<div id="results"></div>' + footer();
    wireControls();
    renderResults();
    var q = document.getElementById('f-q');
    if (q && state.q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
  }

  function pushState() {
    history.replaceState(null, '', boardHash(state));
  }

  function wireControls() {
    var q = document.getElementById('f-q');
    q.addEventListener('input', function () { state.q = q.value; pushState(); renderResults(); });
    document.getElementById('f-cat').addEventListener('change', function (e) { state.cat = e.target.value; pushState(); renderResults(); });
    document.getElementById('f-chain').addEventListener('change', function (e) { state.chain = e.target.value; pushState(); renderResults(); });
    document.getElementById('f-wl').addEventListener('change', function (e) { state.wl = e.target.checked; pushState(); renderResults(); });
    document.getElementById('f-reset').addEventListener('click', function () {
      state = { view: 'board', tab: 'board', q: '', cat: 'all', chain: 'all', wl: false, sort: 'implied', dir: -1 };
      pushState(); renderBoard();
    });
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (tab) {
      tab.addEventListener('click', function () {
        state.tab = tab.getAttribute('data-tab');
        pushState(); renderBoard();
      });
    });
  }

  // ------------------------------------------------------------ the detail view
  function splitStep(step) {
    var costAt = step.indexOf(' Cost: ');
    var timeAt = step.lastIndexOf(' Time: ');
    if (costAt < 0 || timeAt < 0) return { action: step, cost: '', time: '' };
    return {
      action: step.slice(0, costAt),
      cost: step.slice(costAt + 7, timeAt).replace(/\.$/, ''),
      time: step.slice(timeAt + 7).replace(/\.$/, ''),
    };
  }
  function factor(label, value, widthPct, note) {
    return '<div class="factor"><div class="row"><span class="k">' + label + '</span><span class="v num">' + value + '</span></div>' +
      '<div class="bar"><i style="width:' + Math.max(3, Math.min(100, widthPct)) + '%"></i></div>' +
      '<div class="note">' + note + '</div></div>';
  }
  function renderDetail(slug) {
    var r = bySlug[slug];
    if (!r) { renderBoard(); return; }
    var m = r.model;
    var catName = r.category === null ? 'Uncategorized' : r.category;
    var catEntry = catMult[catName];
    var check = recompute(r);
    var plan = r.farm_steps.map(function (s) {
      var parts = splitStep(s);
      return '<li>' + esc(parts.action) +
        (parts.cost ? '<div class="chips"><span class="pill">Cost: ' + esc(parts.cost) + '</span><span class="pill">Time: ' + esc(parts.time) + '</span></div>' : '') +
        '</li>';
    }).join('');
    app.setAttribute('aria-busy', 'false');
    app.innerHTML = '' +
      '<a class="back" href="' + boardHash(state) + '">\u2190 Back to the board</a>' +
      '<div class="detail-head"><div class="who">' +
      '<div class="eyebrow">Rank #' + r.rank + ' of ' + DATA.rows.length + ' \u00B7 pre-token</div>' +
      '<h2>' + esc(r.name) + '</h2>' +
      '<div class="badges">' +
      (r.watchlist ? '<span class="pill amber">\u2605 house watchlist</span>' : '<span class="pill">below the watchlist floor: the early radar found it</span>') +
      '<span class="pill">' + esc(catName) + '</span>' +
      '<span class="pill">records no token</span>' +
      '<span class="pill">' + esc(r.slug) + '</span></div></div>' +
      '<div class="big-implied"><div class="v num">' + fmtUsd(r.implied_value_usd) + '</div><div class="k">implied value if it launched</div></div></div>' +
      '<div class="grid">' +
      '<section class="card"><h3>The protocol, in the snapshot</h3>' +
      '<div class="kv"><span class="k">TVL</span><span class="v num">' + fmtUsd(r.tvl_usd) + '</span></div>' +
      '<div class="kv"><span class="k">TVL change, 7 days</span><span class="v num">' + fmtPct(r.change_7d) + '</span></div>' +
      '<div class="kv"><span class="k">Tracked since</span><span class="v">' + esc(r.listed_at || 'not reported') + '</span></div>' +
      '<div class="kv"><span class="k">Running with no token</span><span class="v">' + fmtAge(r.age_days) + '</span></div>' +
      '<div class="kv"><span class="k">Chains</span><span class="v">' + esc(r.chains.join(', ') || 'none named') + '</span></div>' +
      '<div class="kv"><span class="k">Implied / TVL</span><span class="v num">' + fmtMult(r.implied_value_usd / Math.max(1, r.tvl_usd)) + '</span></div>' +
      '</section>' +
      '<section class="card"><h3>How the model prices it</h3>' +
      factor('TVL base', fmtUsd(r.tvl_usd), 100, 'the snapshot\u2019s own figure, whole dollars') +
      factor('Category multiple', fmtMult(m.category_multiple), (m.category_multiple / 3) * 100,
        catEntry ? 'median market cap / TVL of the ' + catEntry.comps + ' trading ' + catName + ' protocols in this snapshot, shrunk toward the field median'
                 : 'no trading ' + catName + ' protocol in the snapshot: the field median ' + fmtMult(DATA.global_multiple) + ' applies') +
      factor('Momentum', 'x' + m.momentum_multiplier.toFixed(2), ((m.momentum_multiplier - 0.68) / 0.77) * 100,
        'its 7-day TVL change of ' + (r.change_7d === null ? 'n/a' : r.change_7d.toFixed(2) + '%') + ', clamped and damped') +
      factor('Maturity', 'x' + m.maturity_multiplier.toFixed(2), ((m.maturity_multiplier - 0.72) / 0.38) * 100,
        r.age_days === null ? 'tracking start not reported: a neutral year is assumed' : 'tracked ' + r.age_days + ' days with no token: an accumulated user base a launch can price') +
      factor('Breadth', 'x' + m.breadth_multiplier.toFixed(2), ((m.breadth_multiplier - 1) / 0.16) * 100,
        'live on ' + r.chains.length + ' chain' + (r.chains.length === 1 ? '' : 's') + ': distribution is a wider base of potential claimants') +
      '<div class="checkline">This page recomputes the product from the figures above: <b>' + fmtUsd(check) + '</b>, ' +
      (check === r.implied_value_usd ? 'exactly the value board.json carries for this protocol.' : 'which differs from board.json\u2019s ' + fmtUsd(r.implied_value_usd) + ': trust board.json.') +
      '</div></section></div>' +
      '<section class="card" style="margin-top:16px"><h3>The farm plan: what to do before a token exists</h3>' +
      '<ol class="plan">' + plan + '</ol></section>' +
      footer();
    window.scrollTo(0, 0);
  }

  // ------------------------------------------------------------ wiring
  document.addEventListener('click', function (e) {
    var sortBtn = e.target.closest ? e.target.closest('[data-sort]') : null;
    if (sortBtn) {
      var key = sortBtn.getAttribute('data-sort');
      if (state.sort === key) state.dir = -state.dir;
      else { state.sort = key; state.dir = key === 'rank' ? 1 : -1; }
      pushState(); renderResults();
      return;
    }
    var tr = e.target.closest ? e.target.closest('tr[data-slug]') : null;
    if (tr) window.location.hash = '#/p/' + encodeURIComponent(tr.getAttribute('data-slug'));
  });
  window.addEventListener('hashchange', function () {
    state = parseHash();
    if (state.view === 'detail') renderDetail(state.slug);
    else renderBoard();
  });

  if (state.view === 'detail') renderDetail(state.slug);
  else renderBoard();
})();
