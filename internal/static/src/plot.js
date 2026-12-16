import * as theme from "./theme.js";
import {
  defaultPlotHeight,
  newConfigObject,
  newLayoutObject,
  seriesColor,
  themedColorscale,
  themes,
} from "./plotConfig.js";
import { formatFunction } from "./utils.js";
import Plotly from "plotly.js-cartesian-dist";

// Bars narrower than this, in pixels, are unreadable, and Plotly draws each
// one as a separate SVG element. Below that width, bar series are drawn as a
// stepped area instead: a single SVG path per series, which looks the same at
// that scale.
const minBarWidth = 4;

// Minimum average spacing between GC events, in pixels, to draw them as lines
// over the whole plot height.
const minGCSpacing = 6;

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

// Heatmap colors are log-scaled, so that rare buckets (the latency tail)
// remain visible next to the busiest ones. The colorbar gets a tick per
// decade.
const decadeLabels = [
  "1",
  "10",
  "100",
  "1k",
  "10k",
  "100k",
  "1M",
  "10M",
  "100M",
  "1G",
];

const logCount = (v) => Math.log10(1 + v);

const colorbarTicks = (max) => {
  const tickvals = [];
  const ticktext = [];
  for (let i = 0; i < decadeLabels.length && 10 ** i <= Math.max(max, 1); i++) {
    tickvals.push(logCount(10 ** i));
    ticktext.push(decadeLabels[i]);
  }
  return { tickvals, ticktext };
};

const withAlpha = (color, alpha) => {
  const n = Number.parseInt(color.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
};

const plotsDiv = document.getElementById("plots");

class Plot {
  #htmlElt;
  #plotlyLayout;
  #plotlyConfig;
  #maximized = false;
  #cfg;
  #tokens;
  #cachedWidth = null;
  #inViewport = false;
  #observer;
  #updateCount = 0;
  #bucketLabels;
  #heatmapHoverText;
  #heatmapHoverCols = -1;

  // Latest data received, and whether it has been drawn yet. Traces are only
  // built when the plot is actually drawn: plots that are off-screen cost
  // nothing.
  #latest = null;
  #dirty = false;

  constructor(cfg) {
    this.#cfg = cfg;
    this.#tokens = themes[theme.getThemeMode()];

    if (cfg.type == "heatmap") {
      const formatYUnit = formatFunction(cfg.hover.yunit);
      const edges = cfg.custom_data;
      this.#bucketLabels = edges.map((_, y) =>
        heatmapBucketLabel(y, edges, formatYUnit),
      );
    }

    this.#plotlyLayout = newLayoutObject(cfg, this.#maximized, this.#tokens);
    this.#plotlyConfig = newConfigObject(cfg, this.#maximized);
  }

  name() {
    return this.#cfg.name;
  }

  hasTag(tag) {
    return this.#cfg.tags?.includes(tag) ?? false;
  }

  matches(query) {
    if (!query) return true;
    if (!this.#cfg.metrics) return false;
    const q = query.toLowerCase();
    return this.#cfg.metrics.some((m) => m.toLowerCase().includes(q));
  }

  setVisible(visible) {
    this.#htmlElt.hidden = !visible;
  }

  isVisible() {
    return !this.#htmlElt.hidden;
  }

  createElement(div) {
    this.#htmlElt = div;

    this.#observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        this.#inViewport = entry.isIntersecting;
        if (this.#inViewport && this.#dirty) {
          this.render();
        }
      });
    });
    this.#observer.observe(this.#htmlElt);

    // Measure the final CSS width.
    this.#cachedWidth = div.clientWidth;
    this.#plotlyLayout.width = this.#cachedWidth;
    this.#plotlyLayout.height = defaultPlotHeight;

    // Pass a single data with no data to create an empty plot (this removes
    // the 'bad time formatting' warning at startup).
    Plotly.newPlot(
      this.#htmlElt,
      [{ x: [new Date()], showlegend: false, hoverinfo: "skip" }],
      this.#plotlyLayout,
      this.#plotlyConfig,
    );

    this.#htmlElt.infoText = this.#cfg.infoText
      .split("\n")
      .map((line) => `<p>${line}</p>`)
      .join("");
  }

  // Records new data, without drawing it. gc holds the shapes showing GC
  // events, shared by all plots. Returns whether the plot should be drawn now
  // (with render), which depends on its update frequency and whether it's on
  // screen.
  update(xrange, data, gc, force) {
    this.#latest = { xrange, data, gc };
    this.#dirty = true;
    this.#updateCount++;

    const due =
      force ||
      this.#cfg.updateFreq == 0 ||
      this.#updateCount % this.#cfg.updateFreq == 0;
    return due && this.#inViewport;
  }

  #hovertextGrid(nCols) {
    if (this.#heatmapHoverText && this.#heatmapHoverCols === nCols) {
      return this.#heatmapHoverText;
    }
    this.#heatmapHoverCols = nCols;
    this.#heatmapHoverText = this.#bucketLabels.map((label) =>
      Array(nCols).fill(label),
    );
    return this.#heatmapHoverText;
  }

  #heatmapTraces(data) {
    const counts = data.series.get(this.#cfg.name);

    let max = 0;
    const z = counts.map((row) => {
      const out = new Float64Array(row.length);
      for (let i = 0; i < row.length; i++) {
        const v = row[i];
        if (v > max) max = v;
        out[i] = v > 0 ? logCount(v) : 0;
      }
      return out;
    });

    // Empty buckets are transparent, so they show the plot background. Counts
    // are integers, so the color ramp starts at 1.
    const zmax = Math.max(logCount(max), 1);
    const start = logCount(1) / zmax;
    const ramp = themedColorscale(
      this.#cfg.colorscale,
      this.#tokens.heatmapRamp,
    );
    const colorscale = [
      [0, "rgba(0,0,0,0)"],
      [start * 0.99, "rgba(0,0,0,0)"],
      ...ramp.map(([f, c]) => [start + (1 - start) * f, c]),
    ];

    const hover = this.#cfg.hover;
    return [
      {
        type: "heatmap",
        x: data.times,
        y: this.#cfg.buckets,
        z,
        customdata: counts,
        text: this.#hovertextGrid(data.times.length),
        zauto: false,
        zmin: 0,
        zmax,
        colorscale,
        showlegend: false,
        hovertemplate:
          `<b>${hover.yname}</b>: %{text}<br>` +
          `<b>${hover.zname}</b>: %{customdata}<extra></extra>`,
        colorbar: {
          ...colorbarTicks(max),
          thickness: 10,
          len: 0.92,
          outlinewidth: 0,
          tickfont: { size: 11, color: this.#tokens.inkSecondary },
          ticks: "",
          xpad: 8,
        },
      },
    ];
  }

  // Width of the plot area, in pixels.
  #plotWidth() {
    const { l, r } = this.#plotlyLayout.margin;
    return this.#cachedWidth - l - r;
  }

  #seriesTraces(xrange, data) {
    const cfg = this.#cfg;
    const tokens = this.#tokens;
    const times = data.times;
    const serie = data.series.get(cfg.name);

    // Width of a bar, would we draw bars.
    const n = times.length;
    const plotWidth = this.#plotWidth();
    const barWidth =
      n > 1
        ? (plotWidth * (times[n - 1] - times[n - 2])) / (xrange[1] - xrange[0])
        : Infinity;
    const asSteps = barWidth < minBarWidth;
    const stacked =
      cfg.layout.barmode === "stack" || cfg.layout.barmode === "relative";
    const barSeries = cfg.subplots.filter(
      (s) => (s.type || cfg.type) === "bar",
    ).length;

    // Series asking for a named color don't use a categorical slot.
    let slot = 0;
    return cfg.subplots.map((subplot, i) => {
      const color = seriesColor(
        tokens,
        subplot.color ? -1 : slot++,
        subplot.color,
      );
      const type = subplot.type || cfg.type;
      const trace = {
        type,
        x: times,
        y: serie[i],
        name: subplot.name,
        hovertemplate: `<b>${subplot.unitfmt}</b>`,
        stackgroup: subplot.stackgroup,
        hoveron: subplot.hoveron,
      };

      if (type === "bar" && asSteps) {
        trace.type = "scatter";
        trace.mode = "lines";
        trace.line = { color, width: 1, shape: "hvh" };
        if (stacked) {
          trace.stackgroup = "bars";
          trace.fillcolor = withAlpha(color, 0.85);
        } else if (barSeries === 1) {
          trace.fill = "tozeroy";
          trace.fillcolor = withAlpha(color, 0.3);
        } else {
          // Overlapping translucent areas would mix their colors: draw
          // grouped bars as lines.
          trace.line.width = 1.5;
        }
      } else if (type === "bar") {
        // A hairline in the surface color separates stacked segments.
        trace.marker = { color, line: { color: tokens.surface, width: 1 } };
      } else if (subplot.color === "neutral") {
        // A line giving context, such as a limit: draw it as a reference line.
        trace.mode = "lines";
        trace.line = {
          color: tokens.inkSecondary,
          width: 1.5,
          dash: "6px,4px",
        };
      } else {
        trace.mode = "lines";
        trace.line = { color, width: 2 };
        if (subplot.stackgroup) trace.fillcolor = withAlpha(color, 0.3);
      }
      return trace;
    });
  }

  // A dot at the end of each line marks the latest value.
  #endDots(series) {
    const x = [];
    const y = [];
    const color = [];
    for (const trace of series) {
      if (trace.type !== "scatter" || trace.fill || trace.stackgroup) continue;
      if (trace.line.dash) continue;
      const n = trace.y.length;
      if (n === 0 || !Number.isFinite(trace.y[n - 1])) continue;
      x.push(trace.x[n - 1]);
      y.push(trace.y[n - 1]);
      color.push(trace.line.color);
    }
    if (x.length === 0) return [];
    return [
      {
        type: "scatter",
        mode: "markers",
        x,
        y,
        marker: {
          size: 8,
          color,
          line: { color: this.#tokens.surface, width: 2 },
        },
        cliponaxis: false,
        showlegend: false,
        hoverinfo: "skip",
      },
    ];
  }

  // Draws the latest data.
  render() {
    if (!this.#latest) return;
    const { xrange, data, gc } = this.#latest;

    let traces;
    if (this.#cfg.type == "heatmap") {
      traces = this.#heatmapTraces(data);
    } else {
      const series = this.#seriesTraces(xrange, data);
      if (this.#cfg.layout.yaxis.integer) {
        this.#setIntegerTicks(series);
      }
      traces = [...series, ...this.#endDots(series)];
    }
    const shapes = [];
    if (this.#cfg.events != "" && gc?.count > 0) {
      // When GC events are too close to each other, full height lines would
      // veil the plot: only keep the marks.
      // Shapes are copied since Plotly writes into them.
      if (this.#plotWidth() / gc.count >= minGCSpacing) {
        shapes.push({ ...gc.lines });
      }
      shapes.push({ ...gc.marks });
    }
    this.#plotlyLayout.shapes = shapes;

    // Move the xaxis time range.
    this.#plotlyLayout.xaxis.range = xrange;

    if (this.#maximized) {
      this.#plotlyConfig.responsive = true;
    } else {
      this.#plotlyLayout.height = defaultPlotHeight;
      this.#plotlyConfig.responsive = false;
    }
    // Use cached width - only recalculated on resize
    this.#plotlyLayout.width = this.#cachedWidth;

    Plotly.react(this.#htmlElt, traces, this.#plotlyLayout, this.#plotlyConfig);
    this.#dirty = false;
  }

  // On an integer axis (counts), automatic ticks are fine as long as the
  // values are large enough. For small values, force ticks on whole numbers
  // to avoid fractional ones (0.2, 0.4, etc.).
  #setIntegerTicks(series) {
    // Sum the traces since they may be stacked.
    let max = 0;
    const n = series[0]?.y?.length ?? 0;
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (const trace of series) {
        sum += trace.y[i] ?? 0;
      }
      if (sum > max) max = sum;
    }

    const yaxis = this.#plotlyLayout.yaxis;
    if (max < 5) {
      yaxis.tickmode = "linear";
      yaxis.tick0 = 0;
      yaxis.dtick = 1;
      // Keep a constant scale, whether there's something to show or not.
      yaxis.autorange = false;
      yaxis.range = [0, 5];
    } else {
      yaxis.tickmode = "auto";
      yaxis.autorange = true;
    }
  }

  isMaximized() {
    return this.#maximized;
  }

  #rebuildLayout() {
    this.#plotlyLayout = newLayoutObject(
      this.#cfg,
      this.#maximized,
      this.#tokens,
    );
    this.#plotlyConfig = newConfigObject(this.#cfg, this.#maximized);
  }

  maximize() {
    this.#maximized = true;
    this.#rebuildLayout();

    // The card spans all grid columns.
    this.#htmlElt.classList.add("maximized");
    this.#cachedWidth = this.#htmlElt.clientWidth;
    this.#plotlyLayout.width = this.#cachedWidth;
    this.#plotlyLayout.height = plotsDiv.parentElement.clientHeight - 50;

    this.render();
  }

  minimize() {
    this.#maximized = false;
    this.#rebuildLayout();

    this.#htmlElt.classList.remove("maximized");
    this.#cachedWidth = this.#htmlElt.clientWidth;
    this.#plotlyLayout.width = this.#cachedWidth;

    this.render();
  }

  resize() {
    this.updateCachedWidth();
    this.#plotlyLayout.width = this.#cachedWidth;
    if (this.#maximized) {
      this.#plotlyLayout.height = plotsDiv.parentElement.clientHeight - 50;
    } else {
      this.#plotlyLayout.height = defaultPlotHeight;
    }
    if (this.#latest) {
      // Redraw rather than relayout: whether bars fit depends on the width.
      this.render();
    } else {
      Plotly.relayout(this.#htmlElt, {
        width: this.#plotlyLayout.width,
        height: this.#plotlyLayout.height,
      });
    }
  }

  updateCachedWidth() {
    this.#cachedWidth = this.#htmlElt.clientWidth;
  }

  updateTheme() {
    this.#tokens = themes[theme.getThemeMode()];
    const { width, height } = this.#plotlyLayout;
    this.#rebuildLayout();
    this.#plotlyLayout.width = width;
    this.#plotlyLayout.height = height;
    if (this.#latest) {
      this.#dirty = true;
      if (this.#inViewport) this.render();
    } else {
      Plotly.react(
        this.#htmlElt,
        this.#htmlElt.data,
        this.#plotlyLayout,
        this.#plotlyConfig,
      );
    }
  }
}

// Returns the shapes showing GC events within xrange: vertical lines over the
// whole plot height, and short marks along the top edge. All events go in a
// single SVG path per shape, rather than one SVG element each.
const gcEventShapes = (events, xrange, tokens) => {
  let lines = "";
  let marks = "";
  let count = 0;
  for (let i = events.length - 1; i >= 0; i--) {
    const t = events[i].getTime();
    if (t < xrange[0]) break;
    // x in data coordinates (ms), y in paper coordinates.
    lines += `M${t},0V1`;
    marks += `M${t},0.975V1`;
    count++;
  }

  const common = { type: "path", xref: "x", yref: "paper" };
  return {
    count,
    lines: {
      ...common,
      path: lines,
      layer: "below",
      line: { color: tokens.gcLine, width: 1 },
    },
    marks: {
      ...common,
      path: marks,
      line: { color: tokens.gcMark, width: 2 },
    },
  };
};

export { gcEventShapes, Plot };
