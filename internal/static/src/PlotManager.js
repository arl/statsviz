import { Plot, gcEventShapes } from "./plot.js";
import { themes } from "./plotConfig.js";
import * as theme from "./theme.js";

function debounce(fn, delay) {
  let timer = null;
  return function () {
    const context = this;
    const args = arguments;
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(context, args), delay);
  };
}

export default class PlotManager {
  // Plots waiting to be drawn, in order.
  #queue = new Set();
  #drainHandle = null;

  constructor(config) {
    this.container = document.getElementById("plots");
    this.plots = config.series.map((pd) => new Plot(pd));
    this.#attach();

    window.addEventListener(
      "resize",
      debounce(() => {
        this.#resizeAll();
      }, 100)
    );

    requestAnimationFrame(() => this.#resizeAll());
  }

  #attach() {
    this.container.replaceChildren();
    this.plots.forEach((p) => {
      const div = document.createElement("div");
      div.id = p.name();
      div.className = "plot-card";
      // It's important to append the <div> to its container before creating the
      // plot so Plotly knows the <div> dimensions.
      this.container.appendChild(div);
      p.createElement(div);
    });
  }

  update(data, gcEnabled, timeRange, force = false) {
    // X-axis range.
    const now = data.times[data.times.length - 1];
    const xrange = [now - timeRange * 1000, now];

    // GC events shapes, shared by all plots showing them.
    const tokens = themes[theme.getThemeMode()];
    const gc = gcEnabled
      ? gcEventShapes(data.events.get("lastgc") ?? [], xrange, tokens)
      : null;

    // Record the new data in all visible plots, which is cheap, and queue
    // those that need to be drawn.
    for (const p of this.plots) {
      if (p.isVisible() && p.update(xrange, data, gc, force)) {
        // A plot already queued keeps its place, so that all plots are
        // drawn in turn even when data comes faster than they can be drawn.
        this.#queue.add(p);
      }
    }
    if (this.#drainHandle === null) {
      this.#drain();
    }
  }

  // Draws queued plots for up to 12ms per frame, to leave time for the UI.
  #drain() {
    this.#drainHandle = null;
    const start = performance.now();
    for (const p of this.#queue) {
      if (performance.now() - start >= 12) break;
      this.#queue.delete(p);
      if (p.isVisible()) p.render();
    }
    if (this.#queue.size > 0) {
      this.#drainHandle = requestAnimationFrame(() => this.#drain());
    }
  }

  #resizeAll() {
    this.plots.forEach((p) => {
      const gd = document.getElementById(p.name());
      // We're being super defensive here to ensure that the div is
      // actually there (or Plotly.resize would fail).
      if (!gd || !p.isVisible()) return;
      const { offsetWidth: w, offsetHeight: h } = gd;
      if (w === 0 || h === 0) return;

      p.resize();
    });
  }
}
