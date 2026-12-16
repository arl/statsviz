// Canvas drawing for the plots: path builders for uPlot series, and the
// overlays (GC events, end dots, heatmaps) drawn from uPlot hooks.
//
// Coordinates are canvas pixels: CSS pixels times the device pixel ratio.
import uPlot from "uplot";
import { canvasFont, withAlpha } from "./plotConfig.js";

const X = (u, v) => u.valToPos(v, "x", true);
const Y = (u, v) => u.valToPos(v, "y", true);

// Returns the canvas x of the left edge of the cells of points i0 to i1+1:
// cells span from the middle with the previous point to the middle with the
// next one.
const cellEdges = (u, xs, i0, i1) => {
  const n = i1 - i0 + 1;
  const edges = new Float64Array(n + 1);
  const px = (i) => X(u, xs[i]);
  for (let k = 1; k < n; k++) {
    edges[k] = (px(i0 + k - 1) + px(i0 + k)) / 2;
  }
  const first = px(i0);
  const last = px(i1);
  edges[0] = n > 1 ? first - (edges[1] - first) : first - 1;
  edges[n] = n > 1 ? last + (last - edges[n - 1]) : last + 1;
  return edges;
};

// Average distance between points, in CSS pixels.
export const pointSpacing = (u, xs, xrange) => {
  const n = xs.length;
  if (n < 2) return Infinity;
  const span = xrange[1] - xrange[0];
  return (
    (u.bbox.width / uPlot.pxRatio) * ((xs[n - 1] - xs[0]) / (n - 1) / span)
  );
};

// Returns a uPlot path builder for bar series. layoutOf(seriesIdx) describes
// how to draw the series at the time of the call:
//
//   - lower: the values bars start from (stacked bars), or null for 0.
//   - isTop(i): whether the i-th bar is the top of its stack.
//   - slot, slots: position of the series among grouped bars.
//   - asSteps: whether bars are too thin, and drawn as a stepped area.
//   - fill: the area fill, for steps.
export const barsBuilder = (layoutOf) => (u, si, i0, i1) => {
  const L = layoutOf(si);
  const xs = u.data[0];
  const ys = u.data[si];
  const pr = uPlot.pxRatio;
  const edges = cellEdges(u, xs, i0, i1);
  const base = Y(u, 0);
  const lowerY = (i) => (L.lower ? Y(u, L.lower[i]) : base);

  if (L.asSteps) {
    // An area along the top of the cells, closed along their bottom. Missing
    // values split the area.
    const stroke = new Path2D();
    const fill = L.fill ? new Path2D() : null;
    let start = -1;
    const close = (a, b) => {
      for (let i = b; i >= a; i--) {
        const y = lowerY(i);
        fill.lineTo(edges[i - i0 + 1], y);
        fill.lineTo(edges[i - i0], y);
      }
      fill.closePath();
    };
    for (let i = i0; i <= i1; i++) {
      const v = ys[i];
      if (v == null || Number.isNaN(v)) {
        if (start >= 0 && fill) close(start, i - 1);
        start = -1;
        continue;
      }
      const y = Y(u, v);
      const l = edges[i - i0];
      const r = edges[i - i0 + 1];
      if (start < 0) {
        start = i;
        stroke.moveTo(l, y);
        fill?.moveTo(l, y);
      } else {
        stroke.lineTo(l, y);
        fill?.lineTo(l, y);
      }
      stroke.lineTo(r, y);
      fill?.lineTo(r, y);
    }
    if (start >= 0 && fill) close(start, i1);
    return { stroke, fill, _width: 1, _fill: L.fill };
  }

  // Bars take 80% of their cell, shared between grouped series.
  const fill = new Path2D();
  const radius = 2 * pr;
  for (let i = i0; i <= i1; i++) {
    const v = ys[i];
    if (v == null || Number.isNaN(v)) continue;
    const l = edges[i - i0];
    const cell = edges[i - i0 + 1] - l;
    const width = (cell * 0.8) / L.slots;
    const x = l + cell * 0.1 + L.slot * width;
    const yv = Y(u, v);
    const y0 = lowerY(i);
    let top = Math.min(yv, y0);
    const bottom = Math.max(yv, y0);
    const isTop = L.isTop(i);
    // A gap in the surface color separates stacked segments.
    if (!isTop && bottom - top > 2 * pr) top += pr;
    const h = bottom - top;
    if (h < 0.5) continue;
    const w = Math.max(width - (L.slots > 1 ? pr : 0), pr);
    if (isTop && yv <= y0 && h > radius && w > 2 * radius) {
      fill.roundRect(x, top, w, h, [radius, radius, 0, 0]);
    } else {
      fill.rect(x, top, w, h);
    }
  }
  return { stroke: null, fill, _width: 0 };
};

// Draws GC events: thin lines over the whole plot height (if they're not too
// dense) and short marks along its top edge.
export const drawGCEvents = (u, times, tokens, { lines, marks }) => {
  if (!times || times.length === 0) return;
  const { ctx } = u;
  const { left, top, width, height } = u.bbox;
  const pr = uPlot.pxRatio;
  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top, width, height);
  ctx.clip();
  if (lines) {
    const p = new Path2D();
    for (const t of times) {
      const x = Math.round(X(u, t)) + 0.5;
      p.moveTo(x, top);
      p.lineTo(x, top + height);
    }
    ctx.strokeStyle = tokens.gcLine;
    ctx.lineWidth = pr;
    ctx.stroke(p);
  }
  if (marks) {
    const p = new Path2D();
    for (const t of times) {
      const x = Math.round(X(u, t)) + 0.5;
      p.moveTo(x, top);
      p.lineTo(x, top + 6 * pr);
    }
    ctx.strokeStyle = tokens.gcMark;
    ctx.lineWidth = 2 * pr;
    ctx.stroke(p);
  }
  ctx.restore();
};

// Draws a dot on the latest value of the given series.
export const drawEndDots = (u, seriesIdxs, tokens) => {
  const { ctx } = u;
  const pr = uPlot.pxRatio;
  const xs = u.data[0];
  const n = xs.length;
  if (n === 0) return;
  const x = X(u, xs[n - 1]);
  ctx.save();
  ctx.lineWidth = 2 * pr;
  ctx.strokeStyle = tokens.surface;
  for (const si of seriesIdxs) {
    const s = u.series[si];
    const v = u.data[si][n - 1];
    if (!s.show || v == null || !Number.isFinite(v)) continue;
    ctx.beginPath();
    ctx.arc(x, Y(u, v), 4 * pr, 0, 2 * Math.PI);
    ctx.fillStyle = s._stroke;
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
};

// Heatmap colors are log-scaled, so that rare buckets (the latency tail)
// remain visible next to the busiest ones.
export const logCount = (v) => Math.log10(1 + v);

const decadeLabels = ["1", "10", "100", "1k", "10k", "100k", "1M", "10M"];

// Draws heatmaps: one cell per bucket and point in time. Cells are painted
// into a small image (a pixel per cell), which is then stretched over the plot.
export class HeatmapDrawer {
  #canvas = document.createElement("canvas");
  #image = null;

  // counts[bucket][point], lut: the color ramp (RGB bytes).
  draw(u, counts, lut, tokens) {
    const xs = u.data[0];
    const n = xs.length;
    const nb = counts.length;
    let max = 0;
    for (const row of counts) {
      for (let i = 0; i < n; i++) if (row[i] > max) max = row[i];
    }
    const zmax = Math.max(logCount(max), 1);
    this.#drawColorbar(u, lut, max, zmax, tokens);
    if (n === 0 || max === 0) return;

    if (!this.#image || this.#image.width !== n || this.#image.height !== nb) {
      this.#canvas.width = n;
      this.#canvas.height = nb;
      this.#image = new ImageData(n, nb);
    }
    // Counts are integers: the color ramp starts at 1, 0 is transparent.
    const start = logCount(1) / zmax;
    const steps = lut.length / 3 - 1;
    const px = this.#image.data;
    for (let b = 0; b < nb; b++) {
      const row = counts[b];
      let o = (nb - 1 - b) * n * 4;
      for (let i = 0; i < n; i++, o += 4) {
        const v = row[i];
        if (!(v > 0)) {
          px[o + 3] = 0;
          continue;
        }
        const f = (logCount(v) / zmax - start) / (1 - start);
        const c = Math.round(Math.min(1, Math.max(0, f)) * steps) * 3;
        px[o] = lut[c];
        px[o + 1] = lut[c + 1];
        px[o + 2] = lut[c + 2];
        px[o + 3] = 255;
      }
    }
    const ctx2 = this.#canvas.getContext("2d");
    ctx2.putImageData(this.#image, 0, 0);

    // Each column is stretched over its cell, in case points aren't evenly
    // spaced in time.
    const { ctx } = u;
    const { left, top, width, height } = u.bbox;
    const y0 = Y(u, nb - 0.5);
    const y1 = Y(u, -0.5);
    const edges = cellEdges(u, xs, 0, n - 1);
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, top, width, height);
    ctx.clip();
    ctx.imageSmoothingEnabled = false;
    for (let i = 0; i < n; i++) {
      const l = Math.round(edges[i]);
      const r = Math.round(edges[i + 1]);
      if (r <= left || l >= left + width) continue;
      ctx.drawImage(this.#canvas, i, 0, 1, nb, l, y0, r - l, y1 - y0);
    }
    ctx.restore();
  }

  // A slim vertical color ramp on the right of the plot, labeled by decade.
  #drawColorbar(u, lut, max, zmax, tokens) {
    const { ctx } = u;
    const pr = uPlot.pxRatio;
    const { left, top, width, height } = u.bbox;
    const x = left + width + 12 * pr;
    const w = 10 * pr;
    const start = logCount(1) / zmax;
    const steps = lut.length / 3 - 1;
    const posOf = (t) => top + height * (1 - t);

    ctx.save();
    const gradient = ctx.createLinearGradient(0, posOf(start), 0, posOf(1));
    for (let k = 0; k <= 8; k++) {
      const c = Math.round((k / 8) * steps) * 3;
      gradient.addColorStop(
        k / 8,
        `rgb(${lut[c]},${lut[c + 1]},${lut[c + 2]})`,
      );
    }
    ctx.fillStyle = gradient;
    ctx.fillRect(x, posOf(1), w, posOf(start) - posOf(1));

    ctx.fillStyle = tokens.inkSecondary;
    ctx.font = canvasFont(11, 400, pr);
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    for (
      let k = 0;
      k < decadeLabels.length && 10 ** k <= Math.max(max, 1);
      k++
    ) {
      ctx.fillText(
        decadeLabels[k],
        x + w + 6 * pr,
        posOf(logCount(10 ** k) / zmax),
      );
    }
    ctx.restore();
  }
}

// Returns the fill of a single bar series drawn as a stepped area.
export const stepFill = (color) => withAlpha(color, 0.3);
export const stackFill = (color) => withAlpha(color, 0.85);
