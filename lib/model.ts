// Token Launch Radar: the model.
//
// The board ranks every protocol in the sealed snapshot that records no token yet, by an implied
// value: what its token would be worth if it issued one at the valuation the snapshot's own
// already-trading protocols actually carry. Nothing here is a hardcoded list of names: the
// multiples are calibrated from the snapshot itself, per category, at the moment the program runs.
//
//   implied = TVL x category multiple x momentum x maturity x breadth
//
// - category multiple: the median market-cap/TVL ratio of the snapshot's token-bearing protocols
//   in the same category, shrunk toward the snapshot-wide median (weight 6) so thin categories
//   borrow strength from the whole field, then clamped to [0.04, 3].
// - momentum: the seven-day TVL change, clamped to [-40, +60] percent, at 0.8 points of multiple
//   per point of growth, the result clamped to [0.68, 1.45]: a rising protocol's launch prices in
//   its trajectory; a shrinking one is discounted, never erased.
// - maturity: 0.72 + 0.38 x (1 - e^(-age/420d)): a protocol tracked for years with no token has an
//   accumulated user base a launch can price; a fortnight-old one is unproven. Saturates near 1.10.
// - breadth: +2% per chain beyond the first, capped at eight: distribution across chains is a
//   wider base of potential claimants, worth a little, not a lot.
//
// A protocol whose token already trades is never on the board: the dashboard sets those aside in a
// live view carrying the market's own market cap, so the board ranks only launches still to come.
// The board's coverage is two-tier: above the snapshot's $50M floor it takes the house's watchlist
// exactly (the vetted set: a large protocol the rule left out is a wrapped, bridged or parented
// product of a token that already trades, not a launch candidate), and below the floor it ranges
// over every pre-token protocol that is not an exchange venue, a versioned pool, or a wrapped or
// staked product — the early ones a radar exists to find before they cross the floor.

/** One protocol of the sealed snapshot, exactly the ten fields the file carries. */
export interface SnapshotProtocol {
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

/** The sealed snapshot: DefiLlama's protocols at one fetch, plus the house's watchlist. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The calibration the snapshot itself produced: one multiple per category, and the field's. */
export interface Calibration {
  global_multiple: number;
  comp_protocols: number;
  by_category: Map<string, { multiple: number; comps: number }>;
}

/** The four factors one protocol's implied value is built from, kept for the detail view. */
export interface ModelFactors {
  category_multiple: number;
  comp_count: number;
  momentum_multiplier: number;
  maturity_multiplier: number;
  breadth_multiplier: number;
  age_days: number | null;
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
  watchlist: boolean;
  age_days: number | null;
  implied_value_usd: number;
  model: ModelFactors;
  farm_steps: string[];
}

/** A protocol whose token already trades: the market's own figures, no model. */
export interface LiveRow {
  slug: string;
  name: string;
  symbol: string | null;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number;
  change_7d: number | null;
  fdv_tvl: number;
}

/** Everything the dashboard renders: the board, the live set, the calibration, the counts. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  global_multiple: number;
  comp_protocols: number;
  categories: { category: string; multiple: number; comps: number }[];
  counts: { protocols: number; pre_token: number; board: number; watchlist: number; live: number };
  rows: BoardRow[];
  live: LiveRow[];
}

export const MODEL_VERSION = 'comp-calibrated-1';

/** How many already-trading protocols the dashboard's live view carries, by market cap. */
export const LIVE_ROWS = 30;

const DAY_MS = 86_400_000;

/** Read the sealed snapshot's JSON, tolerating only the shape the file is documented to carry. */
export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (typeof raw.as_of !== 'string' || !Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot: not the documented shape (as_of, protocols, watchlist)');
  }
  return raw;
}

/** Whole days from the day DefiLlama began tracking a protocol to the snapshot's day, or null. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Whether DefiLlama records no token for a protocol: no CoinGecko id and no symbol. */
export function recordsNoToken(p: SnapshotProtocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** A whole word that marks a wrapped or staked product of a token that already trades. */
const WRAPPED_OR_STAKED = /\b(wrapped|staked|staking)\b/i;

/**
 * Whether the early radar may rank a protocol below the watchlist floor: it records no token, is
 * not an exchange's own venue, is not a versioned pool of another protocol, and is not a wrapped
 * or staked product wearing a token that already trades. The watchlist is added on top of this,
 * unconditionally.
 */
export function isRankable(p: SnapshotProtocol): boolean {
  return recordsNoToken(p) && p.category !== 'CEX' && !VERSIONED.test(p.name) && !WRAPPED_OR_STAKED.test(p.name);
}

/**
 * Whether the board takes a protocol at all. Above the floor, the board takes the watchlist and
 * only the watchlist: a protocol up there that the house's rule left out was left out for a
 * reason the snapshot's ten fields do not carry (a parent protocol, a bridged or wrapped product
 * like WBTC or Coinbase Bridge), and ranking it as a launch candidate would price someone else's
 * token. Below the floor no such vetting exists, so the radar ranges over every rankable one.
 */
export function isOnBoard(p: SnapshotProtocol, snapshot: Snapshot, watch: Set<string>): boolean {
  if (watch.has(p.slug)) return true;
  return p.tvl_usd < snapshot.floor_usd && isRankable(p);
}

/** The median of a non-empty list of numbers. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/**
 * Calibrate the multiples from the snapshot's own trading protocols: for each category, the
 * median market-cap/TVL of its token-bearing members, shrunk toward the field's median with a
 * prior weight of six protocols, then clamped so no thin or eccentric category runs away.
 */
export function calibrate(protocols: SnapshotProtocol[]): Calibration {
  const comps = protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const global = median(comps.map((p) => p.mcap_usd! / p.tvl_usd));
  const ratios = new Map<string, number[]>();
  for (const p of comps) {
    const key = p.category ?? 'Uncategorized';
    const list = ratios.get(key);
    if (list === undefined) ratios.set(key, [p.mcap_usd! / p.tvl_usd]);
    else list.push(p.mcap_usd! / p.tvl_usd);
  }
  const byCategory = new Map<string, { multiple: number; comps: number }>();
  for (const [category, list] of ratios) {
    const shrunk = (list.length * median(list) + 6 * global) / (list.length + 6);
    byCategory.set(category, { multiple: round4(clamp(shrunk, 0.04, 3)), comps: list.length });
  }
  return { global_multiple: round4(global), comp_protocols: comps.length, by_category: byCategory };
}

/** The multiple one protocol is priced at: its category's calibrated one, or the field's. */
function multipleFor(p: SnapshotProtocol, cal: Calibration): { multiple: number; comps: number } {
  const hit = cal.by_category.get(p.category ?? 'Uncategorized');
  return hit === undefined ? { multiple: cal.global_multiple, comps: 0 } : hit;
}

/** The four factors and the implied value they make, for one protocol under one calibration. */
export function impliedValue(
  p: SnapshotProtocol,
  asOf: string,
  cal: Calibration,
): { implied: number; factors: ModelFactors } {
  const { multiple, comps } = multipleFor(p, cal);
  const growth = clamp(p.change_7d ?? 0, -40, 60);
  const momentum = round4(clamp(1 + growth * 0.008, 0.68, 1.45));
  const age = ageDays(asOf, p.listed_at);
  const maturity = round4(0.72 + 0.38 * (1 - Math.exp(-(age ?? 365) / 420)));
  const breadth = round4(1 + 0.02 * Math.min(Math.max(p.chains.length - 1, 0), 8));
  const implied = Math.max(1, Math.round(p.tvl_usd * multiple * momentum * maturity * breadth));
  return {
    implied,
    factors: {
      category_multiple: multiple,
      comp_count: comps,
      momentum_multiplier: momentum,
      maturity_multiplier: maturity,
      breadth_multiplier: breadth,
      age_days: age,
    },
  };
}

// ------------------------------------------------------------------ farm plans
//
// A farm plan is five steps, each one string the gate reads: the action, then what it costs, then
// how long it takes. The action comes from a playbook per kind of protocol; the figures come from
// the protocol itself — its cheapest chain's gas, a capital band scaled to its TVL, its own age
// and chain count — so two protocols' plans read alike in shape and differ in every number.

/** Typical cost of one ordinary transaction per chain, as a budget line a farmer can plan on. */
const CHAIN_GAS: { chain: string; cost: string; rank: number }[] = [
  { chain: 'Solana', cost: 'about $0.01 in network fees', rank: 1 },
  { chain: 'Polygon', cost: 'about $0.01-$0.05 in gas', rank: 2 },
  { chain: 'Base', cost: 'under $0.10 in gas', rank: 3 },
  { chain: 'Arbitrum', cost: 'about $0.10-$0.40 in gas', rank: 4 },
  { chain: 'Optimism', cost: 'about $0.05-$0.30 in gas', rank: 5 },
  { chain: 'BSC', cost: 'about $0.15-$0.60 in gas', rank: 6 },
  { chain: 'Avalanche', cost: 'about $0.20-$1.00 in gas', rank: 7 },
  { chain: 'Ethereum', cost: 'about $6-$20 in gas at ordinary fees', rank: 9 },
];

/** The cheapest chain a protocol runs on, by the gas table; unknown chains sit between the L2s and Ethereum. */
function cheapestChain(p: SnapshotProtocol): { name: string; cost: string } {
  let best: { name: string; cost: string; rank: number } = { name: p.chains[0] ?? 'its main chain', cost: 'roughly $0.50-$2 in gas', rank: 8 };
  for (const name of p.chains) {
    const hit = CHAIN_GAS.find((c) => c.chain === name);
    const rank = hit === undefined ? 8 : hit.rank;
    if (rank < best.rank) best = { name, cost: hit === undefined ? 'roughly $0.50-$2 in gas' : hit.cost, rank };
  }
  return best;
}

/** The working capital a farm position in this protocol wants, scaled to the protocol's own TVL. */
function capitalBand(p: SnapshotProtocol): string {
  if (p.tvl_usd >= 100_000_000) return '$1,000-$5,000';
  if (p.tvl_usd >= 25_000_000) return '$500-$2,500';
  if (p.tvl_usd >= 10_000_000) return '$250-$1,000';
  return '$100-$500';
}

/** The core farming action for a kind of protocol: what a user actually does there, weekly. */
function coreAction(category: string | null): string {
  switch (category) {
    case 'Dexs':
      return 'swap in both directions through its busiest pairs and add liquidity to the deepest pool, so both trading volume and LP share accrue to your wallet';
    case 'Lending':
    case 'Uncollateralized Lending':
      return 'supply a blue-chip asset as collateral, then borrow a modest amount against it and re-supply part of the borrow once, keeping the health factor above 2 at all times';
    case 'CDP':
    case 'CDP Manager':
    case 'Algo-Stables':
    case 'Dual-Token Stablecoin':
      return 'open a vault with a blue-chip collateral, mint its stablecoin at a conservative collateral ratio above 200%, and hold or deploy the minted balance inside the protocol';
    case 'Derivatives':
    case 'Interest Rate Derivatives':
      return 'trade its perpetuals or rate markets with small, deliberate size in both directions, building genuine volume and open-interest history rather than one large trade';
    case 'Options':
    case 'Options Vault':
      return 'buy and sell options through its vaults on a weekly cycle, or deposit into the option vault and let the strategy roll, so premiums and volume both record your wallet';
    case 'Synthetics':
      return 'mint or trade its synthetic assets against staked collateral and keep the position open, rebalancing when the debt pool shifts';
    case 'Yield':
    case 'Yield Aggregator':
    case 'Liquidity Manager':
      return 'deposit into its flagship vault or managed position and leave the deposit to compound, rotating once a month rather than chasing every new vault';
    case 'Leveraged Farming':
    case 'Farm':
      return 'open a modest leveraged position on its most liquid farm, at no more than 2x, and keep it inside its liquidation buffer through a full week of volatility';
    case 'Bridge':
    case 'Cross Chain Bridge':
    case 'Canonical Bridge':
      return 'bridge real assets across its routes in both directions, favouring the routes with the thinnest traffic, and hold the bridged balance on the far side for some days';
    case 'Liquid Staking':
    case 'Staking Pool':
    case 'Restaking':
    case 'Liquid Restaking':
    case 'Restaked BTC':
    case 'Anchor BTC':
    case 'Decentralized BTC':
      return 'stake or restake a working amount and hold the receipt token in the same wallet, unstaking nothing, so the wallet shows a continuous staking balance over time';
    case 'RWA':
      return 'complete its onboarding where it asks for it, then hold a position in its tokenised treasury or credit product rather than trading in and out';
    case 'Risk Curators':
    case 'Onchain Capital Allocator':
    case 'Collateral Management':
    case 'Collateral Markets':
      return 'deposit into two of its curated vaults rather than one, so your balance sits under more than one curator strategy, and leave both deposits untouched';
    case 'Basis Trading':
      return 'fund its basis vault and hold the position through several funding cycles, adding on a negative-funding week instead of withdrawing';
    case 'Launchpad':
      return 'take part in one of its launches with a small allocation and hold what it issues past the first week, rather than flipping it on day one';
    case 'Prediction Market':
      return 'trade a handful of its markets on both sides over several weeks, sized small, so the wallet shows a real trading history and not one bet';
    case 'Indexes':
      return 'mint or buy its index token and hold it, adding on a monthly cadence, so the wallet accrues a continuous index balance';
    case 'Payments':
    case 'Crypto Card Issuer':
      return 'route ordinary spending or payments through it weekly, with real transactions in both directions, rather than a single deposit left idle';
    case 'Insurance':
      return 'underwrite a small amount of cover in its pools and leave the capital through a full cover period';
    case 'Privacy':
      return 'make periodic private transfers or shielded deposits of modest size, on a human cadence, and keep the shielded balance rather than round-tripping it';
    default:
      return 'use its core product with real funds every week — deposits, trades or positions the protocol itself records — rather than opening an account and leaving it idle';
  }
}

/** The second, deepening action: a second chain, a second feature, or the governance surface. */
function depthAction(p: SnapshotProtocol): string {
  if (p.chains.length > 1) {
    const other = p.chains.find((c) => c !== cheapestChain(p).name) ?? p.chains[1]!;
    return `Repeat the core action on ${other}, its next chain, with a smaller position: a launch that rewards usage usually counts chains separately, and a second chain roughly doubles the record your wallet leaves.`;
  }
  return 'Add the protocol\u2019s second feature to your routine — its governance vote, its referral or points page, or its secondary market — so the wallet\u2019s history is not a single repeated action.';
}

/** One protocol's farm plan: five steps, each with its cost and its time, each within 20..600 characters. */
export function farmSteps(p: SnapshotProtocol, age: number | null): string[] {
  const cheap = cheapestChain(p);
  const capital = capitalBand(p);
  const years = age === null ? null : Math.floor(age / 365);
  const track = years !== null && years >= 1 ? ` It has run ${years} year${years === 1 ? '' : 's'} with no token, so patience, not size, is the edge.` : '';
  const steps = [
    `Set up one wallet you control and fund it on ${cheap.name}, the cheapest chain ${p.name} runs on, keeping a separate gas float. Cost: ${cheap.cost} per transaction, plus a $10-$30 float for a season of transactions. Time: 20-30 minutes, once.`,
    `Put ${capital} of working capital to work: ${coreAction(p.category)}. Cost: the capital itself, at risk in the protocol, plus ${cheap.cost} per transaction to open. Time: 15-45 minutes to open, then held continuously.`,
    `${depthAction(p)} Cost: a second, smaller position of $100-$500 plus gas on that chain. Time: about 20 minutes to set up, then held alongside the first.`,
    `Stay active on a weekly cadence: repeat the core action in modest size, vote where it holds governance, and screenshot every position with its date for your own records.${track} Cost: ${cheap.cost} per weekly transaction. Time: about 10 minutes a week, every week, until a launch is announced.`,
    `Prepare for a launch that may never come: follow ${p.name}'s official channels, keep the position open through any snapshot rumour, and if a token is announced, claim only through links on the protocol's own site and verify the contract address twice before signing. Cost: nothing. Time: 5 minutes a week of watching, and 30 careful minutes on any claim day.`,
  ];
  return steps.map((s) => (s.length > 600 ? `${s.slice(0, 596)}...` : s));
}

// ------------------------------------------------------------------ the board

/** The protocols whose token already trades, largest market cap first, for the dashboard's live view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !recordsNoToken(p) && p.mcap_usd !== null && p.mcap_usd > 0)
    .sort((a, b) => b.mcap_usd! - a.mcap_usd! || (a.slug < b.slug ? -1 : 1))
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      symbol: p.symbol,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd!,
      change_7d: p.change_7d,
      fdv_tvl: round4(p.mcap_usd! / Math.max(1, p.tvl_usd)),
    }));
}

/** Build the ranked board, the live set and the dashboard's data from one snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const cal = calibrate(snapshot.protocols);
  const watch = new Set(snapshot.watchlist);
  const chosen = new Map<string, SnapshotProtocol>();
  for (const p of snapshot.protocols) if (isOnBoard(p, snapshot, watch)) chosen.set(p.slug, p);
  const scored = [...chosen.values()].map((p) => ({ p, ...impliedValue(p, snapshot.as_of, cal) }));
  scored.sort(
    (a, b) => b.implied - a.implied || b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0),
  );
  const board: BoardRow[] = scored.map((s, i) => ({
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
    watchlist: watch.has(s.p.slug),
    age_days: s.factors.age_days,
    implied_value_usd: s.implied,
    model: s.factors,
    farm_steps: farmSteps(s.p, s.factors.age_days),
  }));
  const live = liveRows(snapshot);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    global_multiple: cal.global_multiple,
    comp_protocols: cal.comp_protocols,
    categories: [...cal.by_category.entries()]
      .map(([category, v]) => ({ category, multiple: v.multiple, comps: v.comps }))
      .sort((a, b) => b.comps - a.comps || (a.category < b.category ? -1 : 1)),
    counts: {
      protocols: snapshot.protocols.length,
      pre_token: snapshot.protocols.filter(recordsNoToken).length,
      board: board.length,
      watchlist: snapshot.watchlist.length,
      live: live.length,
    },
    rows: board,
    live,
  };
  return { board, radar };
}

/** The first reason the gate would refuse this board, or null when it passes every row of it. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows, outside 100..4000`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let previous = Number.POSITIVE_INFINITY;
  let allSame = true;
  for (let i = 0; i < board.length; i++) {
    const row = board[i]!;
    if (!slugs.has(row.slug)) return `row ${i + 1}: slug ${row.slug} is not in the snapshot`;
    if (seen.has(row.slug)) return `row ${i + 1}: slug ${row.slug} appears twice`;
    seen.add(row.slug);
    if (row.rank !== i + 1) return `row ${i + 1}: rank is ${row.rank}, not ${i + 1}`;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd <= 0 || row.implied_value_usd > 1e14) {
      return `row ${i + 1}: implied_value_usd ${row.implied_value_usd} is not a positive whole number within the cap`;
    }
    if (row.implied_value_usd > previous) return `row ${i + 1}: implied value rises as rank ascends`;
    if (row.implied_value_usd !== board[0]!.implied_value_usd) allSame = false;
    previous = row.implied_value_usd;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `row ${i + 1}: ${row.farm_steps.length} farm steps, outside 3..12`;
    for (const step of row.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) return `row ${i + 1}: a farm step is ${len} characters once trimmed, outside 20..600`;
    }
  }
  if (allSame && board.length > 1) return 'every implied value is the same: the board ranks nothing';
  for (const slug of snapshot.watchlist) if (!seen.has(slug)) return `watchlist slug ${slug} is missing from the board`;
  return null;
}

/** The dashboard's data as a script: window.RADAR, written beside dashboard/ in /output. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
