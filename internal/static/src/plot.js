import uPlot from "uplot";
import * as theme from "./theme.js";
import * as ui from "./ui.js";
import {
  canvasFont,
  colorRamp,
  formatTime,
  seriesColor,
  themes,
  tickFormatter,
  valueFormatter,
  withAlpha,
} from "./plotConfig.js";
import {
  barsBuilder,
  drawEndDots,
  drawGCEvents,
  HeatmapDrawer,
  pointSpacing,
} from "./draw.js";
import { formatFunction } from "./utils.js";

// Bars narrower than this, in CSS pixels, are unreadable: below that width,
// bar series are drawn as a stepped area.
const minBarWidth = 3;

// Minimum average spacing between GC events, in pixels, to draw them as lines
// over the whole plot height.
const minGCSpacing = 6;

// Time increments of the x axis ticks, in ms.
const timeIncrs = [
  1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 21600, 43200,
  86400,
].map((s) => s * 1000);

// Allowed tick increments on integer axes (counts): no fractional ticks.
const integerIncrs = [];
for (let e = 0; e < 16; e++) {
  for (const m of [1, 2, 5]) integerIncrs.push(m * 10 ** e);
}

// Stroke icons, in the style of the navbar ones.
const icon = (paths) =>
  `<svg class="icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const icons = {
  download: icon('<path d="M8 2.5v7M5 6.5l3 3 3-3M2.5 11v2.5h11V11"/>'),
  info: icon(
    '<circle cx="8" cy="8" r="6.25"/><path d="M8 7.25v4"/><circle cx="8" cy="4.75" r=".5" fill="currentColor"/>',
  ),
  maximize: icon(
    '<path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/>',
  ),
  minimize: icon(
    '<path d="M6 2.5V6H2.5M13.5 6H10V2.5M10 13.5V10h3.5M2.5 10H6v3.5"/>',
  ),
};

const escapeHTML = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );

// Bucket edges are stored in cfg.custom_data.
const heatmapBucketLabel = (bucket, edges, formatYUnit) => {
  if (bucket === 0) {
    return `(-Inf, ${formatYUnit(edges[bucket])})`;
  }
  if (bucket === edges.length - 1) {
    return `[${formatYUnit(edges[bucket])}, +Inf)`;
  }
  return `[${formatYUnit(edges[bucket - 1])}, ${formatYUnit(edges[bucket])})`;
};

class Plot {
  #cfg;
  #tokens;
  #isHeatmap;

  // DOM: a card with a header (title, buttons), the plot and its legend.
  #card;
  #body;
  #legend;
  #tooltip;
  #maxButton;
  #legendItems = [];

  // The uPlot instance, rebuilt on theme changes.
  #u = null;
  #maximized = false;
  #inViewport = false;
  #updateCount = 0;

  // Latest data received, and whether it has been drawn yet. Plots that are
  // off-screen cost nothing.
  #latest = null;
  #dirty = false;

  // What's being drawn: the x range, and the values (see #stack).
  #xrange = [Date.now() - 60_000, Date.now()];
  #frame = null;

  // Series plots.
  #kinds = []; // per subplot: 'bar', 'line' or 'ref' (a reference line)
  #colors = [];
  #formatters = [];
  #hidden = new Set();
  #beforeClick = null; // hidden series before a legend click
  #barMode;
  #barLayouts = [];
  #bars;

  // Heatmaps.
  #heatmap = null;
  #bucketLabels;
  #zeros = new Float64Array(0);

  constructor(cfg) {
    this.#cfg = cfg;
    this.#tokens = themes[theme.getThemeMode()];
    this.#isHeatmap = cfg.type === "heatmap";

    if (this.#isHeatmap) {
      const formatYUnit = formatFunction(cfg.hover.yunit);
      const edges = cfg.custom_data;
      this.#bucketLabels = edges.map((_, y) =>
        heatmapBucketLabel(y, edges, formatYUnit),
      );
      this.#heatmap = new HeatmapDrawer();
    } else {
      this.#kinds = cfg.subplots.map((s) => {
        if ((s.type || cfg.type) === "bar") return "bar";
        return s.color === "neutral" ? "ref" : "line";
      });
      this.#formatters = cfg.subplots.map((s) => valueFormatter(s.unitfmt));
      const mode = cfg.layout.barmode;
      this.#barMode =
        mode === "stack" || mode === "relative"
          ? "stack"
          : mode === "overlay"
            ? "overlay"
            : "group";
      this.#bars = barsBuilder((si) => this.#barLayouts[si - 1]);
      this.#setColors();
    }
  }

  name() {
    return this.#cfg.name;
  }

  hasTag(tag) {
    return this.#cfg.tags?.includes(tag) ?? false;
  }

  // Reports whether the plot's name, title or one of its metrics (user plots
  // have none) contains query, ignoring case.
  matches(query) {
    if (!query) return true;
    const q = query.toLowerCase();
    const { name, title, metrics } = this.#cfg;
    return [name, title, ...(metrics ?? [])].some((s) =>
      s?.toLowerCase().includes(q),
    );
  }

  setVisible(visible) {
    this.#card.hidden = !visible;
  }

  isVisible() {
    return !this.#card.hidden;
  }

  isMaximized() {
    return this.#maximized;
  }

  #setColors() {
    // Series asking for a named color don't use a categorical slot.
    let slot = 0;
    this.#colors = this.#cfg.subplots.map((s, k) => {
      if (this.#kinds[k] === "ref") return this.#tokens.inkSecondary;
      return seriesColor(this.#tokens, s.color ? -1 : slot++, s.color);
    });
  }

  createElement(card) {
    const cfg = this.#cfg;
    this.#card = card;
    card.innerHTML = `
      <div class="plot-header">
        <h2 class="plot-title"></h2>
        <div class="plot-actions">
          <button type="button" class="plot-btn" data-action="download" title="Download as PNG" aria-label="Download as PNG">${icons.download}</button>
          <button type="button" class="plot-btn" data-action="info" title="Plot info" aria-label="Plot info">${icons.info}</button>
          <button type="button" class="plot-btn" data-action="maximize" title="Maximize" aria-label="Maximize">${icons.maximize}</button>
        </div>
      </div>
      <div class="plot-body"></div>
      <div class="plot-legend"></div>
      <div class="plot-tooltip" hidden></div>`;
    card.querySelector(".plot-title").textContent = cfg.title;
    this.#body = card.querySelector(".plot-body");
    this.#legend = card.querySelector(".plot-legend");
    this.#tooltip = card.querySelector(".plot-tooltip");
    this.#maxButton = card.querySelector('[data-action="maximize"]');

    const infoText = cfg.infoText
      .split("\n")
      .map((line) => `<p>${line}</p>`)
      .join("");
    card.querySelector(".plot-actions").addEventListener("click", (e) => {
      const button = e.target.closest("button");
      switch (button?.dataset.action) {
        case "download":
          this.#download();
          break;
        case "info":
          ui.showPlotInfo(button, infoText);
          break;
        case "maximize":
        case "minimize":
          ui.toggleMaximize(this);
          break;
      }
    });

    if (!this.#isHeatmap) this.#createLegend();

    new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        this.#inViewport = entry.isIntersecting;
        if (this.#inViewport && this.#dirty) {
          this.render();
        }
      });
    }).observe(card);

    // The plot takes whatever room the card leaves it.
    new ResizeObserver(() => this.#syncSize()).observe(this.#body);

    this.#build();
  }

  #createLegend() {
    this.#legend.replaceChildren();
    this.#legendItems = this.#cfg.subplots.map((s, k) => {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "legend-item";
      item.setAttribute("aria-pressed", "true");
      item.title = "Click to show/hide, double-click to show only this";
      item.innerHTML = `<span class="legend-swatch swatch-${this.#kinds[k]}"></span><span class="legend-name"></span><span class="legend-value"></span>`;
      item.querySelector(".legend-name").textContent = s.name;
      item.addEventListener("click", (e) => this.#legendClick(k, e.detail));
      this.#legend.appendChild(item);
      return {
        item,
        swatch: item.querySelector(".legend-swatch"),
        value: item.querySelector(".legend-value"),
        text: "",
      };
    });
    this.#paintLegend();
  }

  #paintLegend() {
    this.#legendItems.forEach((it, k) =>
      it.swatch.style.setProperty("--swatch", this.#colors[k]),
    );
  }

  // A click shows or hides a series. A double-click undoes the first click's
  // toggle, then shows only that series, or every series if it already was
  // the only one shown.
  #legendClick(k, clicks) {
    if (clicks === 2 && this.#beforeClick) {
      const before = this.#beforeClick;
      this.#beforeClick = null;
      const n = this.#legendItems.length;
      const alone = !before.has(k) && before.size === n - 1;
      const hidden = new Set();
      if (!alone) for (let i = 0; i < n; i++) if (i !== k) hidden.add(i);
      this.#setHidden(hidden);
      return;
    }
    this.#beforeClick = clicks === 1 ? new Set(this.#hidden) : null;
    const hidden = new Set(this.#hidden);
    if (hidden.has(k)) hidden.delete(k);
    else hidden.add(k);
    this.#setHidden(hidden);
  }

  #setHidden(hidden) {
    this.#hidden = hidden;
    this.#legendItems.forEach((it, k) => {
      const show = !hidden.has(k);
      it.item.classList.toggle("off", !show);
      it.item.setAttribute("aria-pressed", String(show));
    });
    const u = this.#u;
    u?.batch(() =>
      this.#legendItems.forEach((_, k) => {
        const show = !hidden.has(k);
        if (u.series[k + 1].show !== show) u.setSeries(k + 1, { show });
      }),
    );
    // Stacks change: recompute them.
    if (this.#latest) this.render();
  }

  // Shows the latest values in the legend.
  #updateLegend(raw) {
    this.#legendItems.forEach((it, k) => {
      const values = raw[k];
      const n = values?.length ?? 0;
      const text = n > 0 ? this.#formatters[k](values[n - 1]) : "";
      if (text !== it.text) {
        it.text = text;
        it.value.textContent = text;
      }
    });
  }

  #build() {
    this.#u?.destroy();
    const width = this.#body.clientWidth;
    const height = this.#body.clientHeight;
    const empty = this.#isHeatmap
      ? [[], []]
      : [[], ...this.#cfg.subplots.map(() => [])];
    this.#u = new uPlot(this.#options(width, height), empty, this.#body);
  }

  #options(width, height) {
    const cfg = this.#cfg;
    const t = this.#tokens;
    const pr = uPlot.pxRatio;
    const font = canvasFont(11);

    const xAxis = {
      stroke: t.inkSecondary,
      font,
      space: 70,
      incrs: timeIncrs,
      size: 28,
      gap: 4,
      grid: { show: false },
      ticks: { show: true, stroke: t.axis, width: 1, size: 4 },
      border: { show: true, stroke: t.axis, width: 1 },
      // Labels are centered on their tick: drop those that would overflow on
      // the right.
      values: (u, splits) => {
        const right = u.width - 26;
        return splits.map((v) =>
          u.valToPos(v, "x") + u.bbox.left / uPlot.pxRatio > right
            ? null
            : formatTime(v),
        );
      },
    };
    const yAxis = {
      stroke: t.inkSecondary,
      font,
      labelFont: font,
      label: cfg.layout.yaxis.title || undefined,
      labelSize: 16,
      labelGap: 0,
      size: 52,
      gap: 6,
      space: 36,
      ticks: { show: false },
      grid: { show: !this.#isHeatmap, stroke: t.grid, width: 1 },
    };

    let series;
    let yScale;
    if (this.#isHeatmap) {
      const nb = cfg.buckets.length;
      const formatYUnit = formatFunction(cfg.hover.yunit);
      const { tickvals = [], ticktext = [] } = cfg.layout.yaxis;
      const labels = new Map(
        tickvals.map((v, i) => [v, formatYUnit(ticktext[i])]),
      );
      yAxis.splits = () => tickvals;
      yAxis.values = (u, splits) => splits.map((v) => labels.get(v) ?? "");
      yScale = { auto: false, range: [-0.5, nb - 0.5] };
      series = [{}, { paths: () => null, points: { show: false } }];
    } else {
      const fmt = tickFormatter(cfg.layout.yaxis.ticksuffix);
      yAxis.values = (u, splits) => splits.map(fmt);
      if (cfg.layout.yaxis.integer) yAxis.incrs = integerIncrs;
      yScale = { range: (u, min, max) => this.#yRange(min, max) };
      series = [{}, ...cfg.subplots.map((s, k) => this.#seriesOptions(k, pr))];
    }

    return {
      width,
      height,
      ms: 1,
      padding: [12, this.#isHeatmap ? 64 : 14, 0, 2],
      legend: { show: false },
      select: { show: false },
      cursor: {
        x: !this.#isHeatmap,
        y: false,
        points: { show: false },
        drag: { x: false, y: false, setScale: false },
      },
      scales: {
        x: { time: true, range: () => this.#xrange },
        y: yScale,
      },
      axes: [xAxis, yAxis],
      series,
      hooks: {
        drawAxes: [(u) => this.#drawUnder(u)],
        draw: [(u) => this.#drawOver(u)],
        setCursor: [(u) => this.#hover(u)],
      },
    };
  }

  #seriesOptions(k, pr) {
    const s = this.#cfg.subplots[k];
    const color = this.#colors[k];
    const common = {
      label: s.name,
      show: !this.#hidden.has(k),
      points: { show: false },
    };
    switch (this.#kinds[k]) {
      case "bar":
        return {
          ...common,
          stroke: color,
          fill: this.#barMode === "overlay" ? withAlpha(color, 0.7) : color,
          width: 0,
          paths: this.#bars,
        };
      case "ref":
        // A line giving context, such as a limit: draw it as a reference line.
        return { ...common, stroke: color, width: 1.5, dash: [6 * pr, 4 * pr] };
      default:
        return { ...common, stroke: color, width: 2 };
    }
  }

  #yRange(min, max) {
    if (min == null || max == null || !Number.isFinite(min + max)) {
      return [0, 1];
    }
    // Bars and counts start from zero.
    const zeroBased =
      this.#cfg.layout.yaxis.integer || this.#kinds.includes("bar");
    if (zeroBased) {
      min = Math.min(min, 0);
      max = Math.max(max, 0);
    }
    // Keep a constant scale for small counts, whether there's something to
    // show or not.
    if (this.#cfg.layout.yaxis.integer && min >= 0 && max < 5) return [0, 5];
    if (min === max) {
      const d = Math.abs(min) * 0.1 || 1;
      return [min - d, max + d];
    }
    const pad = (max - min) * 0.05;
    return [
      zeroBased && min === 0 ? 0 : min - pad,
      zeroBased && max === 0 ? 0 : max + pad,
    ];
  }

  // Times of the events (such as GCs) this plot shows, if any.
  #events() {
    return this.#latest?.events?.get(this.#cfg.events);
  }

  // Draws below the series.
  #drawUnder(u) {
    const times = this.#events();
    if (!times) return;
    const width = u.bbox.width / uPlot.pxRatio;
    const lines = times.length > 0 && width / times.length >= minGCSpacing;
    if (lines) drawGCEvents(u, times, this.#tokens, { lines: true });
  }

  // Draws over the series.
  #drawOver(u) {
    if (this.#isHeatmap && this.#frame) {
      const lut = (this.#heatmap.lut ??= colorRamp(
        this.#cfg.colorscale,
        this.#tokens.heatmapRamp,
      ));
      this.#heatmap.draw(u, this.#frame.counts, lut, this.#tokens);
    }
    const times = this.#events();
    if (times) drawGCEvents(u, times, this.#tokens, { marks: true });
    if (!this.#isHeatmap) {
      // A dot at the end of each line marks the latest value.
      const lines = [];
      this.#kinds.forEach((kind, k) => kind === "line" && lines.push(k + 1));
      drawEndDots(u, lines, this.#tokens);
    }
  }

  #hover(u) {
    const tip = this.#tooltip;
    const { left, top, idx } = u.cursor;
    if (idx == null || left == null || left < 0 || !this.#frame) {
      tip.hidden = true;
      return;
    }

    let html;
    if (this.#isHeatmap) {
      const hover = this.#cfg.hover;
      const b = Math.round(u.posToVal(top, "y"));
      const counts = this.#frame.counts;
      if (b < 0 || b >= counts.length) {
        tip.hidden = true;
        return;
      }
      html =
        `<div class="tt-row"><span class="tt-name">${escapeHTML(hover.yname)}</span><span class="tt-value">${escapeHTML(this.#bucketLabels[b])}</span></div>` +
        `<div class="tt-row"><span class="tt-name">${escapeHTML(hover.zname)}</span><span class="tt-value">${counts[b][idx] ?? 0}</span></div>`;
    } else {
      html = `<div class="tt-time">${formatTime(u.data[0][idx])}</div>`;
      this.#cfg.subplots.forEach((s, k) => {
        if (this.#hidden.has(k)) return;
        const v = this.#formatters[k](this.#frame.raw[k][idx]);
        html += `<div class="tt-row"><span class="legend-swatch swatch-${this.#kinds[k]}" style="--swatch:${escapeHTML(this.#colors[k])}"></span><span class="tt-name">${escapeHTML(s.name)}</span><span class="tt-value">${escapeHTML(v)}</span></div>`;
      });
    }
    tip.innerHTML = html;
    tip.hidden = false;

    // Next to the cursor, on the side where it fits.
    const ob = u.over.getBoundingClientRect();
    const cb = this.#card.getBoundingClientRect();
    const cx = ob.left - cb.left + left;
    const cy = ob.top - cb.top + top;
    const tw = tip.offsetWidth;
    const th = tip.offsetHeight;
    let x = cx + 14;
    if (x + tw > cb.width - 4) x = Math.max(4, cx - 14 - tw);
    let y = cy + 14;
    if (y + th > cb.height - 4) y = Math.max(4, cb.height - 4 - th);
    tip.style.transform = `translate(${x}px, ${y}px)`;
  }

  // Records new data, without drawing it. events holds the times of events
  // (such as GCs) by event name, shared by all plots. Returns whether the plot
  // should be drawn now (with render), which depends on its update frequency
  // and whether it's on screen.
  update(xrange, data, events, force) {
    this.#latest = { xrange, data, events };
    this.#dirty = true;
    this.#updateCount++;

    const due =
      force ||
      this.#cfg.updateFreq == 0 ||
      this.#updateCount % this.#cfg.updateFreq == 0;
    return due && this.#inViewport;
  }

  // Values to draw. Stacked bars are drawn from lower to the top of their
  // segment (drawn), while raw has the actual values.
  #stack(data) {
    const raw = data.series.get(this.#cfg.name);
    const n = data.times.length;
    const drawn = raw.slice();
    const lower = raw.map(() => null);
    let topPos = null;
    let topNeg = null;
    if (this.#barMode === "stack") {
      // Positive values stack up, negative ones down.
      const pos = new Float64Array(n);
      const neg = new Float64Array(n);
      topPos = new Int16Array(n).fill(-1);
      topNeg = new Int16Array(n).fill(-1);
      this.#kinds.forEach((kind, k) => {
        if (kind !== "bar" || this.#hidden.has(k)) return;
        const values = raw[k];
        const lo = new Float64Array(n);
        const up = new Float64Array(n);
        for (let i = 0; i < n; i++) {
          const v = values[i];
          if (v < 0) {
            lo[i] = neg[i];
            neg[i] += v;
            up[i] = neg[i];
            topNeg[i] = k;
          } else {
            lo[i] = pos[i];
            if (v > 0) {
              pos[i] += v;
              topPos[i] = k;
            }
            up[i] = pos[i];
          }
        }
        lower[k] = lo;
        drawn[k] = up;
      });
    }
    return { raw, drawn, lower, topPos, topNeg };
  }

  #layoutBars(frame, times) {
    const visibleBars = this.#kinds.filter(
      (kind, k) => kind === "bar" && !this.#hidden.has(k),
    ).length;
    const slots = this.#barMode === "group" ? Math.max(1, visibleBars) : 1;
    const spacing = pointSpacing(this.#u, times, this.#xrange);
    const asSteps = (spacing * 0.8) / slots < minBarWidth;
    const stacked = this.#barMode === "stack";
    let slot = 0;

    this.#barLayouts = this.#kinds.map((kind, k) => {
      if (kind !== "bar") return null;
      const color = this.#colors[k];
      const raw = frame.raw[k];
      let fill = null;
      if (stacked) {
        fill = withAlpha(color, 0.85);
      } else if (visibleBars === 1) {
        fill = withAlpha(color, 0.3);
      }
      // Otherwise, overlapping translucent areas would mix their colors: draw
      // grouped bars as lines.
      return {
        lower: frame.lower[k],
        slots,
        slot: slots > 1 && !this.#hidden.has(k) ? slot++ : 0,
        asSteps,
        fill,
        isTop: stacked
          ? (i) => (raw[i] < 0 ? frame.topNeg[i] : frame.topPos[i]) === k
          : () => true,
      };
    });
  }

  // Draws the latest data.
  render() {
    if (!this.#latest || !this.#u) return;
    const { xrange, data } = this.#latest;
    const u = this.#u;
    this.#xrange = xrange;

    if (this.#isHeatmap) {
      const n = data.times.length;
      if (this.#zeros.length !== n) this.#zeros = new Float64Array(n);
      this.#frame = { counts: data.series.get(this.#cfg.name) };
      // Draw now (see draw hooks), not in a microtask.
      u.batch(() => u.setData([data.times, this.#zeros]));
    } else {
      const frame = this.#stack(data);
      this.#frame = frame;
      this.#layoutBars(frame, data.times);
      u.batch(() => u.setData([data.times, ...frame.drawn]));
      this.#updateLegend(frame.raw);
    }
    this.#dirty = false;
  }

  #syncSize() {
    const u = this.#u;
    const width = this.#body.clientWidth;
    const height = this.#body.clientHeight;
    if (!u || width === 0 || height === 0) return;
    if (width === u.width && height === u.height) return;
    u.batch(() => u.setSize({ width, height }));
    // Whether bars fit depends on the width.
    if (this.#latest && !this.#isHeatmap) this.render();
  }

  maximize() {
    this.#maximized = true;
    this.#card.classList.add("maximized");
    this.#setMaxButton("minimize", "Restore", icons.minimize);
    this.resize();
  }

  minimize() {
    this.#maximized = false;
    this.#card.classList.remove("maximized");
    this.#card.style.height = "";
    this.#setMaxButton("maximize", "Maximize", icons.maximize);
  }

  #setMaxButton(action, title, svg) {
    const b = this.#maxButton;
    b.dataset.action = action;
    b.title = title;
    b.setAttribute("aria-label", title);
    b.innerHTML = svg;
  }

  // Called on window resizes: a maximized plot fills the window height.
  resize() {
    if (!this.#maximized) return;
    const main = document.getElementById("main-content");
    this.#card.style.height = `${main.clientHeight - 16}px`;
  }

  updateTheme() {
    this.#tokens = themes[theme.getThemeMode()];
    if (this.#isHeatmap) {
      this.#heatmap.lut = null;
    } else {
      this.#setColors();
      this.#paintLegend();
    }
    this.#build();
    if (this.#latest) {
      this.#dirty = true;
      if (this.#inViewport) this.render();
    }
  }

  // Saves the plot as an image: title, plot and legend.
  #download() {
    const u = this.#u;
    if (!u) return;
    const pr = uPlot.pxRatio;
    const t = this.#tokens;
    const src = u.ctx.canvas;
    const items = this.#isHeatmap
      ? []
      : this.#cfg.subplots
          .map((s, k) => ({ name: s.name, k }))
          .filter(({ k }) => !this.#hidden.has(k));

    const titleH = 40 * pr;
    const legendH = items.length > 0 ? 32 * pr : 8 * pr;
    const canvas = document.createElement("canvas");
    canvas.width = src.width;
    canvas.height = titleH + src.height + legendH;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = t.surface;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = t.ink;
    ctx.font = canvasFont(14, 600, pr);
    ctx.textBaseline = "middle";
    ctx.fillText(this.#cfg.title, 16 * pr, titleH / 2 + 2 * pr);
    ctx.drawImage(src, 0, titleH);

    ctx.font = canvasFont(11, 400, pr);
    const gap = 16 * pr;
    const swatch = 12 * pr;
    const widths = items.map(
      ({ name }) => swatch + 6 * pr + ctx.measureText(name).width,
    );
    let x = (canvas.width - widths.reduce((a, w) => a + w + gap, -gap)) / 2;
    const y = titleH + src.height + legendH / 2;
    items.forEach(({ name, k }, j) => {
      ctx.fillStyle = this.#colors[k];
      if (this.#kinds[k] === "bar") {
        ctx.fillRect(x + pr, y - 5 * pr, 10 * pr, 10 * pr);
      } else if (this.#kinds[k] === "ref") {
        for (let d = 0; d < swatch; d += 7 * pr) {
          ctx.fillRect(x + d, y - pr, Math.min(4 * pr, swatch - d), 2 * pr);
        }
      } else {
        ctx.fillRect(x, y - pr, swatch, 2 * pr);
      }
      ctx.fillStyle = t.inkSecondary;
      ctx.fillText(name, x + swatch + 6 * pr, y);
      x += widths[j] + gap;
    });

    canvas.toBlob((blob) => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${this.#cfg.name}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
  }
}

// Returns the times (ms) of the events within xrange.
const eventTimes = (events, xrange) => {
  const times = [];
  for (let i = events.length - 1; i >= 0; i--) {
    const t = events[i].getTime();
    if (t < xrange[0]) break;
    times.push(t);
  }
  return times;
};

export { eventTimes, Plot };
