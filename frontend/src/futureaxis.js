// X axis that keeps labelling time past the last candle (TradingView style): klinecharts only ticks existing bars,
// so we extend the default ticks across the empty right-hand space by projecting the bar interval forward.
import { registerXAxis } from 'klinecharts';

const LABEL_PX = 90;

export function initFutureAxis(chart, getTz) {
  registerXAxis({
    name: 'future',
    createTicks: ({ bounding, defaultTicks }) => {
      const data = chart.getDataList();
      const n = data.length;
      if (n < 2) return defaultTicks;
      const last = data[n - 1].timestamp;
      const period = last - data[n - 2].timestamp;
      if (!(period > 0)) return defaultTicks;
      const fmt = new Intl.DateTimeFormat('en-GB', {
        timeZone: getTz(), hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
      });
      const parts = (ts) => Object.fromEntries(fmt.formatToParts(ts).map((p) => [p.type, p.value]));
      const space = chart.getBarSpace();
      const lastX = chart.convertToPixel({ dataIndex: n - 1 }, { paneId: 'candle_pane' }).x;
      if (!Number.isFinite(lastX) || lastX >= bounding.width) return defaultTicks;

      const step = Math.max(1, Math.ceil(LABEL_PX / space));
      const ticks = defaultTicks.slice();
      const from = ticks.length ? Math.max(...ticks.map((t) => t.coord)) + LABEL_PX : lastX + LABEL_PX / 2;
      let prev = parts(ticks.length ? ticks[ticks.length - 1].value : last);
      for (let i = Math.max(1, Math.ceil((from - lastX) / space)); lastX + i * space < bounding.width - LABEL_PX / 2; i += step) {
        const ts = last + i * period;
        const p = parts(ts);
        const text = p.day !== prev.day ? `${p.month}-${p.day}` : `${p.hour}:${p.minute}`;
        ticks.push({ text, coord: lastX + i * space, value: ts });
        prev = p;
      }
      return ticks;
    },
  });
  chart.setPaneOptions({ id: 'x_axis_pane', axisOptions: { name: 'future' } });
}
