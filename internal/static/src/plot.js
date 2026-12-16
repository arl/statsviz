import * as theme from "./theme.js";
import {
  defaultPlotHeight,
  newConfigObject,
  newLayoutObject,
  themeColors,
} from "./plotConfig.js";
import { formatFunction } from "./utils.js";
import Plotly from "plotly.js-cartesian-dist";

// Bars narrower than this, in pixels, are unreadable, and Plotly draws each
// one as a separate SVG element. Below that width, bar series are drawn as a
// stepped area instead: a single SVG path per series, which looks the same at
// that scale.
const minBarWidth = 4;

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

const plotsDiv = document.getElementById("plots");

class Plot {
  #htmlElt;
  #plotlyLayout;
  #plotlyConfig;
  #lastData;
  #updateCount;
  #maximized;
  #cfg;
  #dataTemplate;
  #cachedWidth;
  #inViewport = false;
  #observer;
  #bucketLabels;
  #heatmapHoverText;
  #heatmapHoverCols;

  // Latest data received, and whether it has been drawn yet. Traces are only
  // built when the plot is actually drawn: plots that are off-screen cost
  // nothing.
  #latest = null;
  #dirty = false;

  constructor(cfg) {
    cfg.layout.paper_bgcolor = themeColors[theme.getThemeMode()].paper_bgcolor;
    cfg.layout.plot_bgcolor = themeColors[theme.getThemeMode()].plot_bgcolor;
    cfg.layout.font_color = themeColors[theme.getThemeMode()].font_color;

    this.#maximized = false;
    this.#cfg = cfg;
    this.#updateCount = 0;
    this.#dataTemplate = [];
    this.#lastData = [{ x: new Date() }];
    this.#cachedWidth = null;

    if (this.#cfg.type == "heatmap") {
      const hover = this.#cfg.hover;
      const formatYUnit = formatFunction(hover.yunit);
      const edges = this.#cfg.custom_data;
      this.#bucketLabels = edges.map((_, y) =>
        heatmapBucketLabel(y, edges, formatYUnit),
      );
      this.#heatmapHoverCols = -1;
      this.#dataTemplate.push({
        type: "heatmap",
        x: null,
        y: this.#cfg.buckets,
        z: null,
        showlegend: false,
        colorscale: this.#cfg.colorscale,
        hoverongaps: false,
        hovertemplate:
          `<b>${hover.yname}</b>: %{text}<br>` +
          `<b>${hover.zname}</b>: %{z}<extra></extra>`,
      });
    } else {
      this.#dataTemplate = this.#cfg.subplots.map((subplot) => {
        return {
          type: this.#cfg.type,
          x: null,
          y: null,
          name: subplot.name,
          hovertemplate: `<b>${subplot.unitfmt}</b>`,
        };
      });
    }

    this.#plotlyLayout = newLayoutObject(cfg, this.#maximized);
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
      this.#lastData,
      this.#plotlyLayout,
      this.#plotlyConfig,
    );

    this.#htmlElt.infoText = this.#cfg.infoText
      .split("\n")
      .map((line) => `<p>${line}</p>`)
      .join("");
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

  #extractData(xrange, data) {
    const serie = data.series.get(this.#cfg.name);

    if (this.#cfg.type == "heatmap") {
      this.#dataTemplate[0].x = data.times;
      this.#dataTemplate[0].z = serie;
      this.#dataTemplate[0].text = this.#hovertextGrid(data.times.length);
      this.#dataTemplate[0].colorbar = { len: "350", lenmode: "pixels" };
    } else {
      // Width of a bar, would we draw bars.
      const times = data.times;
      const n = times.length;
      const { l, r } = this.#plotlyLayout.margin;
      const plotWidth = this.#cachedWidth - l - r;
      const barWidth =
        n > 1
          ? (plotWidth * (times[n - 1] - times[n - 2])) /
            (xrange[1] - xrange[0])
          : Infinity;
      const asSteps = barWidth < minBarWidth;
      const stacked =
        this.#cfg.layout.barmode === "stack" ||
        this.#cfg.layout.barmode === "relative";

      for (let i = 0; i < this.#dataTemplate.length; i++) {
        const subplot = this.#cfg.subplots[i];
        const trace = {
          name: subplot.name,
          hovertemplate: `<b>${subplot.unitfmt}</b>`,
          x: times,
          y: serie[i],
          stackgroup: subplot.stackgroup,
          hoveron: subplot.hoveron,
          type: subplot.type || this.#cfg.type,
          marker: { color: subplot.color },
        };
        if (trace.type === "bar" && asSteps) {
          trace.type = "scatter";
          trace.mode = "lines";
          trace.line = { color: subplot.color, width: 1, shape: "hvh" };
          if (stacked) {
            trace.stackgroup = "bars";
          } else {
            trace.fill = "tozeroy";
          }
        }
        this.#dataTemplate[i] = trace;
      }
    }
    return this.#dataTemplate;
  }

  // Records new data, without drawing it. gc is the shape showing GC events,
  // shared by all plots. Returns whether the plot should be drawn now (with
  // render), which depends on its update frequency and whether it's on screen.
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

  // Draws the latest data.
  render() {
    if (!this.#latest) return;
    const { xrange, data, gc } = this.#latest;
    this.#lastData = this.#extractData(xrange, data);

    // Update layout with the GC events shape if necessary.
    if (this.#cfg.events != "") {
      // Copied since Plotly writes into shapes.
      this.#plotlyLayout.shapes = gc ? [{ ...gc }] : [];
    }

    // Move the xaxis time range.
    this.#plotlyLayout.xaxis.range = xrange;

    if (this.#cfg.layout.yaxis.integer) {
      this.#setIntegerTicks();
    }

    if (this.#maximized) {
      this.#plotlyConfig.responsive = true;
    } else {
      this.#plotlyLayout.height = defaultPlotHeight;
      this.#plotlyConfig.responsive = false;
    }

    // Use cached width - only recalculated on resize
    this.#plotlyLayout.width = this.#cachedWidth;

    this.#react();
    this.#dirty = false;
  }

  // On an integer axis (counts), automatic ticks are fine as long as the
  // values are large enough. For small values, force ticks on whole numbers
  // to avoid fractional ones (0.2, 0.4, etc.).
  #setIntegerTicks() {
    // Sum the traces since they may be stacked.
    let max = 0;
    const n = this.#lastData[0]?.y?.length ?? 0;
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (const trace of this.#lastData) {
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

  maximize() {
    this.#maximized = true;
    const plotsDiv = document.getElementById("plots", this.#maximized);

    this.#plotlyLayout = newLayoutObject(this.#cfg, this.#maximized);
    this.#plotlyConfig = newConfigObject(this.#cfg, this.#maximized);

    this.#cachedWidth = plotsDiv.clientWidth;
    this.#plotlyLayout.width = this.#cachedWidth;
    this.#plotlyLayout.height = plotsDiv.parentElement.clientHeight - 50;

    this.render();
  }

  minimize() {
    this.#maximized = false;

    this.#plotlyLayout = newLayoutObject(this.#cfg, this.#maximized);
    this.#plotlyConfig = newConfigObject(this.#cfg, this.#maximized);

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
    if (this.#maximized) {
      this.#cachedWidth = plotsDiv.clientWidth;
    } else {
      this.#cachedWidth = this.#htmlElt.clientWidth;
    }
  }

  #react() {
    Plotly.react(
      this.#htmlElt,
      this.#lastData,
      this.#plotlyLayout,
      this.#plotlyConfig,
    );
  }

  updateTheme() {
    const mode = theme.getThemeMode();
    const { paper_bgcolor, plot_bgcolor, font_color } = themeColors[mode];

    this.#cfg.layout.paper_bgcolor = paper_bgcolor;
    this.#cfg.layout.plot_bgcolor = plot_bgcolor;
    this.#cfg.layout.font_color = font_color;

    Plotly.relayout(this.#htmlElt, {
      paper_bgcolor: paper_bgcolor,
      plot_bgcolor: plot_bgcolor,
      "font.color": font_color,
    });
  }
}

// Returns a shape showing GC events within xrange as vertical lines. All events
// go in a single SVG path, rather than one SVG element each.
const gcEventShape = (events, xrange) => {
  let path = "";
  for (let i = events.length - 1; i >= 0; i--) {
    const t = events[i].getTime();
    if (t < xrange[0]) break;
    // x in data coordinates (ms), y in paper coordinates.
    path += `M${t},0V1`;
  }
  if (path === "") return null;
  return {
    type: "path",
    xref: "x",
    yref: "paper",
    path,
    line: {
      color: "rgb(55, 128, 191)",
      width: 1,
      dash: "longdashdot",
    },
  };
};

export { gcEventShape, Plot };
