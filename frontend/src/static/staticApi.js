// Static (no-server) implementation of the same API the FastAPI backend serves.
// Mirrors backend/main.py: deck building, date stripping, reveal and scoring.
import {
  defaultRanges, defaultRangesFinancials, monteCarlo, monteCarloFinancials, normalizedMarginRange,
  roePayoutHistory, usesFinancialsModel,
} from "./engine.js";

const FRONT_METRICS = ["price", "pe", "revenue_growth", "profit_margin", "debt_to_equity", "fcf", "trailing_12m_return"];
const SEC_SOURCE = "SEC EDGAR XBRL (company facts)";
const YF_SOURCE = "Yahoo Finance (yfinance)";
const BEAT = 0.05;

let playP = null;
let learnP = null;

async function getJson(path, label) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`Couldn't load the ${label} data (${res.status}).`);
  return res.json();
}
const play = () => (playP ??= getJson("./data/play.json", "game"));
const learn = () => (learnP ??= getJson("./data/learn.json", "company"));

async function card(id) {
  const c = (await play()).companies.find((x) => x.id === Number(id));
  if (!c) throw new Error(`No card ${id}`);
  return c;
}

function stripDates(fl) {
  let src = fl.source;
  if (src === SEC_SOURCE) src = "SEC 10-K / 10-Q filed before the decision date";
  else if (src === YF_SOURCE) src = "Yahoo Finance price on the decision date";
  const detail = fl.source === YF_SOURCE ? (fl.detail || "").split(",")[0] : fl.detail;
  return { value: fl.value, date: null, filed: null, source: src, detail, url: null };
}

function packageForDcf(ticker, name, fields, history, growthHist, marginHist, notes = []) {
  const td = fields.total_debt || {};
  const cash = fields.cash || {};
  const nd = td.value != null || cash.value != null ? (td.value || 0) - (cash.value || 0) : null;
  fields.net_debt = { value: nd, date: null, filed: null, source: "Calculated", detail: "Total debt - cash", url: null };
  const required = ["revenue", "fcf", "total_debt", "cash", "shares", "price"];
  const lastMargin = fields.fcf?.value != null && fields.revenue?.value ? fields.fcf.value / fields.revenue.value : null;
  return {
    ticker,
    name,
    fields,
    history,
    growth_history: growthHist,
    margin_history: marginHist,
    defaults: defaultRanges(growthHist, marginHist),
    missing: required.filter((k) => fields[k]?.value == null),
    notes,
    last_fcf_margin: lastMargin,
    negative_fcf: lastMargin != null && lastMargin < 0,
    normalized_margin: lastMargin != null && lastMargin < 0 ? normalizedMarginRange(marginHist) : null,
    model: "dcf",
  };
}

// Mirrors data.add_financials.
function addFinancials(pkg, sector, keRange, ticker) {
  pkg.model = "dcf";
  if (!usesFinancialsModel(ticker, sector)) return pkg;
  const eq = pkg.fields.equity?.value, shares = pkg.fields.shares?.value;
  if (!eq || !shares || eq <= 0) return pkg;
  const [roeHist, payoutHist] = roePayoutHistory(pkg.history);
  const dv = pkg.fields.dividends?.value;
  const s = [...payoutHist].sort((a, b) => a - b), m = s.length >> 1;
  pkg.model = "financials";
  pkg.financials = {
    bvps: eq / shares, dps: dv ? dv / shares : null,
    payout: s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null,
    roe_history: roeHist, payout_history: payoutHist,
    defaults: defaultRangesFinancials(roeHist, keRange),
    why: "For banks, insurers and brokers, debt is raw material (deposits and borrowings), so free cash flow and net debt do not measure what owners get. This card is valued on book equity instead: justified P/B = (ROE - g) / (r - g), with a two-stage dividend discount model as a cross-check. r is the CAPM cost of equity.",
  };
  return pkg;
}

function playPackage(c, blind) {
  const snap = c.snapshot;
  const fields = Object.fromEntries(
    ["revenue", "fcf", "total_debt", "cash", "shares", "price", "equity", "net_income", "dividends", "high_52w", "low_52w"]
      .filter((k) => snap.fields[k]).map((k) => [k, stripDates(snap.fields[k])])
  );
  const n = snap.history.length;
  const history = snap.history.map((h, i) => ({
    end: i < n - 1 ? `FY-${n - 1 - i}` : "Latest FY",
    revenue: h.revenue,
    fcf: h.fcf,
    net_income: h.net_income ?? null,
    equity: h.equity ?? null,
    dividends: h.dividends ?? null,
  }));
  const pkg = packageForDcf(blind ? "" : c.ticker, blind ? "Mystery Company" : c.name, fields, history,
    snap.growth_history, snap.margin_history);
  Object.assign(pkg, publicView(snap.capm, snap.multiples, blind));
  if (pkg.capm) pkg.defaults.wacc = pkg.capm.wacc_range;
  addFinancials(pkg, c.sector, pkg.capm?.ke_range, c.ticker);
  return pkg;
}

// Mirrors capm.public_view: values only, no dates, filing links or fiscal years.
function publicView(cp, mp, blind) {
  const v = (x) => (x == null ? null : typeof x === "object" ? x.value : x);
  const out = { capm: null, multiples: null };
  if (cp && cp.wacc != null) {
    out.capm = {
      rf: v(cp.rf), beta: cp.beta.value, beta_se: cp.beta.se, beta_n: cp.beta.n,
      erp: cp.erp, erp_note: cp.erp_note, ke: cp.ke,
      interest: v(cp.interest), debt_value: cp.debt_value, kd_raw: cp.kd_raw, kd: cp.kd,
      tax_expense: v(cp.tax_expense), pretax_income: v(cp.pretax_income), tax_rate: cp.tax_rate,
      kd_after_tax: cp.kd_after_tax, equity_value: cp.equity_value, weight_equity: cp.weight_equity,
      weight_debt: cp.weight_debt, wacc: cp.wacc, beta_range: cp.beta_range, wacc_range: cp.wacc_range, ke_range: cp.ke_range ?? null,
      notes: cp.notes || [],
    };
  }
  if (mp && mp.own) {
    const own = Object.fromEntries(["pe", "ev_ebitda", "ebitda", "eps", "ev", "price", "ebitda_basis"].map((k) => [k, mp.own[k]]));
    own.ticker = blind ? null : mp.own.ticker;
    out.multiples = {
      own,
      peers: mp.peers.map((p) => ({ ticker: p.ticker, pe: p.pe, ev_ebitda: p.ev_ebitda })),
      peer_median_pe: mp.peer_median_pe, peer_median_ev_ebitda: mp.peer_median_ev_ebitda,
      n_peers_pe: mp.n_peers_pe, n_peers_ev: mp.n_peers_ev,
      implied_price_pe: mp.implied_price_pe, implied_price_ev_ebitda: mp.implied_price_ev_ebitda,
    };
  }
  return out;
}

function shuffle(a) {
  const x = [...a];
  for (let i = x.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [x[i], x[j]] = [x[j], x[i]];
  }
  return x;
}

const correctCall = (ex) => (ex > BEAT ? "buy" : ex < -BEAT ? "sell" : "hold");
const score = (right, conf) => {
  const c = conf ?? 50;
  return right ? Math.round((10 * c) / 50 * 10) / 10 : Math.round((-10 * (c - 50)) / 50 * 10) / 10;
};

function growthSentence(a, actual) {
  if (!a) return null;
  if (actual == null) return "Actual next-year revenue wasn't available to compare with your growth range.";
  const p = (x) => `${(x * 100).toFixed(1)}%`;
  const rng = `${p(a.low)} to ${p(a.high)} range (most likely ${p(a.mode)})`;
  if (actual > a.high)
    return `Revenue actually grew ${p(actual)} the next year, ${((actual - a.high) * 100).toFixed(1)} points above the top of your ${rng}, so you were too cautious about growth.`;
  if (actual < a.low)
    return `Revenue actually grew ${p(actual)} the next year, ${((a.low - actual) * 100).toFixed(1)} points below the bottom of your ${rng}, so you were too optimistic about growth.`;
  return `Revenue actually grew ${p(actual)} the next year, inside your ${rng}, so your growth assumption held up (for year one, at least).`;
}

export const staticApi = {
  isStatic: true,

  async learnInfo() {
    const d = await learn();
    return { pulledAt: d.pulled_at, tickers: Object.keys(d.companies).sort() };
  },

  async learn(ticker) {
    const t = ticker.trim().toUpperCase().replace(".", "-");
    const d = await learn();
    const pkg = d.companies[t];
    if (pkg) return JSON.parse(JSON.stringify(pkg));
    // Not in the bundled set: hand back an empty package so the user can type the numbers in.
    const fields = Object.fromEntries(
      ["revenue", "fcf", "total_debt", "cash", "shares", "price"].map((k) => [
        k,
        { value: null, date: null, filed: null, source: "this web version's data", detail: null, url: null },
      ])
    );
    return packageForDcf(t, t, fields, [], [], [], [
      `${t} isn't in this web version's bundled data, so enter its numbers yourself (from its latest 10-K and today's price). The full app looks up any ticker live.`,
    ]);
  },

  async simulate(payload) {
    return monteCarlo(payload);
  },

  async simulateFinancials(payload) {
    return monteCarloFinancials(payload);
  },

  async cardIds() {
    return { ids: (await play()).companies.map((c) => c.id) };
  },

  async deck(blind, size = 10, ids = null) {
    const companies = (await play()).companies;
    let picks;
    if (ids) {
      const byId = new Map(companies.map((c) => [c.id, c]));
      if (ids.some((i) => !byId.has(i))) throw new Error("Unknown card id");
      picks = ids.slice(0, 20).map((i) => byId.get(i));
    } else picks = shuffle(companies).slice(0, size);
    const cards = picks.map((c, i) => ({
      id: c.id,
      round: i + 1,
      sector: c.sector,
      name: blind ? null : c.name,
      ticker: blind ? null : c.ticker,
      metrics: Object.fromEntries(FRONT_METRICS.map((k) => [k, c.snapshot.fields[k].value])),
      metric_notes: { pe: c.snapshot.fields.pe.detail, debt_to_equity: c.snapshot.fields.debt_to_equity.detail },
      dcf: playPackage(c, blind),
    }));
    return { cards, total_available: companies.length };
  },

  async reveal(id, call) {
    const c = await card(id);
    const r = c.reveal;
    const right = correctCall(r.excess_return);
    const isRight = call.call === right;
    const actual = r.next_year_revenue_growth.value;
    return {
      id: c.id,
      name: c.name,
      ticker: c.ticker,
      sector: c.sector,
      decision_date: c.decision_date,
      end_date: r.end_date,
      stock_return: r.stock_return_12m,
      spy_return: r.spy_return_12m,
      excess_return: r.excess_return,
      your_call: call.call,
      correct_call: right,
      is_right: isRight,
      points: score(isRight, call.confidence),
      confidence: call.confidence,
      analyzed: !!call.analyzed,
      actual_next_year_growth: actual,
      growth_sentence: call.analyzed ? growthSentence(call.assumed_growth, actual) : null,
      baselines: r.baselines || null,
    };
  },

  async datacheckList() {
    return (await play()).companies.map((c) => ({ id: c.id, ticker: c.ticker, name: c.name, sector: c.sector }));
  },

  async datacheckCard(id) {
    return card(id);
  },
};
