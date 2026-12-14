// Simulated broker: market/limit/stop orders, net position, SL/TP, journal.
// Fills are evaluated against each revealed base bar; if one bar touches both
// stop-loss and take-profit, the stop-loss is assumed to fill first (worst case).

export const CONTRACTS = {
  NQ: { pointValue: 20, commission: 2.5 }, // $ per point, $ per side per contract
  MNQ: { pointValue: 2, commission: 0.5 },
};
const TICK = 0.25;
export const roundTick = (p) => Math.round(p / TICK) * TICK;

// Prop-firm style rules. A 0 turns an individual limit off. The numbers here are
// placeholders: set them to your plan's values in the Rules tab.
export const DEFAULT_RULES = {
  enabled: false,
  accountSize: 50000,
  profitTarget: 3000,
  trailingDD: 2000,
  dailyLoss: 0,
  trailMode: 'intraday', // 'intraday' trails peak equity, 'eod' trails the best end-of-day balance
  lockAtStart: true, // the drawdown floor stops rising once it reaches the starting balance
};
const DAY_ORIGIN = 22 * 3600; // trading day rolls at 22:00 UTC, same as the daily chart bars
const WARN_AT = 0.8;

export class Broker {
  constructor() {
    this.rules = { ...DEFAULT_RULES };
    this.reset();
  }

  freshRulesState() {
    return { peak: this.startBalance, day: null, dayStart: this.startBalance, status: 'ok', reason: '', warned: {} };
  }

  reset() {
    this.startBalance = this.rules.accountSize;
    this.rs = this.freshRulesState();
    this.balance = this.startBalance;
    this.contract = this.contract || 'NQ';
    this.pos = null; // {dir, qty, avg, entryT, sl, tp}
    this.orders = []; // {id, type, side, qty, price, slPts, tpPts}
    this.trades = []; // closed trades
    this.nextId = 1;
    this.nextSid = 1; // position id, links a journal trade to its entry screenshot
    this.last = null; // last price
    this.now = 0; // last bar time
  }

  get spec() {
    return CONTRACTS[this.contract];
  }

  unrealized(price = this.last) {
    if (!this.pos || price == null) return 0;
    return (price - this.pos.avg) * this.pos.dir * this.pos.qty * this.spec.pointValue;
  }

  realized() {
    return this.balance - this.startBalance;
  }

  // True once a rule has been broken (or the target hit): no new orders are accepted.
  get locked() {
    if (this.frozen) return true; // race: countdown not finished, or time is up
    return this.rules.enabled && this.rs.status !== 'ok';
  }

  // Market order at the last price. Returns false if there is no price yet.
  market(side, qty, slPts, tpPts) {
    if (this.last == null || qty < 1 || this.locked) return false;
    this.fill(side, qty, this.last, this.now, slPts, tpPts);
    return true;
  }

  place(type, side, qty, price, slPts, tpPts) {
    if (qty < 1 || !(price > 0) || this.locked) return false;
    this.orders.push({ id: this.nextId++, type, side, qty, price: roundTick(price), slPts, tpPts });
    return true;
  }

  cancel(id) {
    this.orders = this.orders.filter((o) => o.id !== id);
  }

  flatten() {
    if (this.pos && this.last != null) {
      this.fill(this.pos.dir > 0 ? 'sell' : 'buy', this.pos.qty, this.last, this.now);
    }
    this.orders = [];
  }

  setBracket(sl, tp) {
    if (!this.pos) return;
    if (sl !== undefined) this.pos.sl = sl;
    if (tp !== undefined) this.pos.tp = tp;
  }

  fill(side, qty, price, t, slPts, tpPts) {
    const dir = side === 'buy' ? 1 : -1;
    const pv = this.spec.pointValue;
    const p = this.pos;
    if (!p) {
      this.pos = { dir, qty, avg: price, entryT: t, sid: this.nextSid++ };
    } else if (p.dir === dir) {
      p.avg = (p.avg * p.qty + price * qty) / (p.qty + qty);
      p.qty += qty;
    } else {
      const closeQty = Math.min(qty, p.qty);
      const gross = (price - p.avg) * p.dir * closeQty * pv;
      const net = gross - 2 * this.spec.commission * closeQty;
      this.balance += net;
      this.trades.push({
        id: this.trades.length + 1,
        side: p.dir > 0 ? 'Long' : 'Short',
        qty: closeQty,
        entry: p.avg,
        exit: price,
        entryT: p.entryT,
        exitT: t,
        pnl: net,
        points: (price - p.avg) * p.dir,
        note: '',
        sid: p.sid,
        sl: p.sl ?? null,
        tp: p.tp ?? null,
      });
      p.qty -= closeQty;
      if (p.qty === 0) this.pos = null;
      const rest = qty - closeQty;
      if (rest > 0) this.pos = { dir, qty: rest, avg: price, entryT: t, sid: this.nextSid++ };
    }
    if (this.pos && (slPts || tpPts)) {
      const d = this.pos.dir;
      if (slPts) this.pos.sl = roundTick(this.pos.avg - d * slPts);
      if (tpPts) this.pos.tp = roundTick(this.pos.avg + d * tpPts);
    }
  }

  // Evaluate resting orders and bracket exits against a bar. Returns a list of event strings.
  process(bar) {
    const events = [];
    this.last = bar.c;
    this.now = bar.t;
    const p = this.pos;
    if (p && (p.sl != null || p.tp != null)) {
      const long = p.dir > 0;
      const slHit = p.sl != null && (long ? bar.l <= p.sl : bar.h >= p.sl);
      const tpHit = p.tp != null && (long ? bar.h >= p.tp : bar.l <= p.tp);
      const exitSide = long ? 'sell' : 'buy';
      if (slHit) {
        const px = long ? Math.min(bar.o, p.sl) : Math.max(bar.o, p.sl);
        this.fill(exitSide, p.qty, px, bar.t);
        events.push('Stop loss hit');
      } else if (tpHit) {
        const px = long ? Math.max(bar.o, p.tp) : Math.min(bar.o, p.tp);
        this.fill(exitSide, p.qty, px, bar.t);
        events.push('Take profit hit');
      }
    }
    for (const o of [...this.orders]) {
      const buy = o.side === 'buy';
      let px = null;
      if (o.type === 'limit') {
        if (buy && bar.l <= o.price) px = Math.min(o.price, bar.o);
        if (!buy && bar.h >= o.price) px = Math.max(o.price, bar.o);
      } else if (o.type === 'stop') {
        if (buy && bar.h >= o.price) px = Math.max(o.price, bar.o);
        if (!buy && bar.l <= o.price) px = Math.min(o.price, bar.o);
      }
      if (px != null) {
        this.orders = this.orders.filter((x) => x.id !== o.id);
        this.fill(o.side, o.qty, px, bar.t, o.slPts, o.tpPts);
        events.push(`${o.type} ${o.side} filled @ ${px.toFixed(2)}`);
      }
    }
    events.push(...this.checkRules(bar));
    return events;
  }

  equity(price = this.last) {
    return this.balance + this.unrealized(price);
  }

  // Lowest equity allowed before the trailing drawdown is breached (null if off).
  ddFloor() {
    const r = this.rules;
    if (!r.trailingDD) return null;
    if (r.fixedFloor) return this.startBalance - r.trailingDD;
    const floor = this.rs.peak - r.trailingDD;
    return r.lockAtStart ? Math.min(floor, this.startBalance) : floor;
  }

  breach(price, t, reason) {
    if (this.pos) this.fill(this.pos.dir > 0 ? 'sell' : 'buy', this.pos.qty, price, t);
    this.orders = [];
    this.rs.status = 'breached';
    this.rs.reason = reason;
    return `⛔ ${reason} - position closed, trading locked`;
  }

  // Evaluate the rules against one bar using its worst-case (and best-case) price.
  checkRules(bar) {
    const r = this.rules;
    const rs = this.rs;
    if (!r.enabled || rs.status !== 'ok') return [];
    const ev = [];
    const day = Math.floor((bar.t - DAY_ORIGIN) / 86400);
    if (rs.day !== day) {
      if (rs.day !== null && r.trailMode === 'eod') rs.peak = Math.max(rs.peak, this.balance);
      rs.day = day;
      rs.dayStart = this.equity(bar.o);
      rs.warned = {};
    }
    const p = this.pos;
    const best = p ? (p.dir > 0 ? bar.h : bar.l) : bar.c;
    const worst = p ? (p.dir > 0 ? bar.l : bar.h) : bar.c;
    if (r.trailMode === 'intraday') rs.peak = Math.max(rs.peak, this.equity(best));
    const worstEq = this.equity(worst);
    const floor = this.ddFloor();

    // Price at which the open position's equity equals limitEq, kept inside the bar's range.
    const limitPrice = (limitEq) => {
      if (!p) return bar.c;
      const px = p.avg + (p.dir * (limitEq - this.balance)) / (p.qty * this.spec.pointValue);
      return Math.min(bar.h, Math.max(bar.l, roundTick(px)));
    };
    if (floor != null && worstEq <= floor) {
      ev.push(this.breach(limitPrice(floor), bar.t, `Trailing drawdown breached (floor ${floor.toFixed(2)})`));
    } else if (r.dailyLoss && rs.dayStart - worstEq >= r.dailyLoss) {
      ev.push(this.breach(limitPrice(rs.dayStart - r.dailyLoss), bar.t, `Daily loss limit of $${r.dailyLoss} breached`));
    } else if (!this.pos && r.profitTarget && this.balance - this.startBalance >= r.profitTarget) {
      rs.status = 'passed';
      rs.reason = `Profit target of $${r.profitTarget} reached`;
      this.orders = [];
      ev.push(`🎯 ${rs.reason}`);
    } else {
      const eq = this.equity(bar.c);
      const warn = (key, used, limit, label) => {
        if (limit && used >= limit * WARN_AT && !rs.warned[key]) {
          rs.warned[key] = true;
          ev.push(`⚠ ${Math.round((used / limit) * 100)}% of ${label} used`);
        }
      };
      // Drawdown "used" = how much of the allowed trailing buffer has been eaten.
      if (floor != null) warn('dd', Math.max(0, r.trailingDD - (eq - floor)), r.trailingDD, 'trailing drawdown');
      warn('daily', rs.dayStart - eq, r.dailyLoss, 'daily loss limit');
    }
    return ev;
  }

  // Numbers for the Rules panel.
  rulesInfo() {
    const r = this.rules;
    const eq = this.equity();
    const floor = this.ddFloor();
    return {
      equity: eq,
      floor,
      ddLeft: floor != null ? Math.max(0, eq - floor) : null,
      dailyUsed: Math.max(0, this.rs.dayStart - eq),
      dailyLeft: r.dailyLoss ? r.dailyLoss - Math.max(0, this.rs.dayStart - eq) : null,
      profit: this.balance - this.startBalance,
      target: r.profitTarget,
      status: r.enabled ? this.rs.status : 'off',
      reason: this.rs.reason,
    };
  }

  setRules(next) {
    const sizeChanged = next.accountSize !== this.rules.accountSize;
    this.rules = { ...this.rules, ...next };
    if (sizeChanged) this.reset();
    return sizeChanged;
  }

  stats() {
    const t = this.trades;
    const wins = t.filter((x) => x.pnl > 0);
    const losses = t.filter((x) => x.pnl <= 0);
    const sum = (a) => a.reduce((s, x) => s + x.pnl, 0);
    const gp = sum(wins);
    const gl = Math.abs(sum(losses));
    return {
      count: t.length,
      winRate: t.length ? (wins.length / t.length) * 100 : 0,
      net: sum(t),
      avgWin: wins.length ? gp / wins.length : 0,
      avgLoss: losses.length ? sum(losses) / losses.length : 0,
      profitFactor: gl ? gp / gl : gp ? Infinity : 0,
    };
  }

  serialize() {
    const { balance, contract, pos, orders, trades, nextId, nextSid, last, now, rules, rs, startBalance } = this;
    return { balance, contract, pos, orders, trades, nextId, nextSid, last, now, rules, rs, startBalance };
  }

  restore(s) {
    if (s) Object.assign(this, s);
  }
}
