import { format } from "d3-format";

// Same stack as Bootstrap, so that plots and navbar share one typeface.
export const fontFamily =
  'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

// A canvas font, sized in CSS pixels times the device pixel ratio.
export const canvasFont = (size, weight = 400, ratio = 1) =>
  `${weight} ${Math.round(size * ratio)}px ${fontFamily}`;

// Design tokens, one set per theme. Everything the plots draw takes its color
// from here, so a theme switch only has to rebuild the plots.
//
// The 8 categorical colors are assigned to series in order (never by rank),
// and the order matters: it keeps neighbor series distinguishable for
// color-blind viewers. Both sets were validated against their own surface
// (lightness band, chroma floor, CVD and normal-vision separation, contrast).
export const themes = {
  light: {
    page: "#f3f4f6",
    surface: "#ffffff",
    ink: "#1f2328",
    inkSecondary: "#656d76",
    grid: "#eef0f2",
    axis: "#d0d7de",
    border: "#e1e4e8",
    gcLine: "rgba(101, 109, 118, 0.28)",
    gcMark: "rgba(101, 109, 118, 0.75)",
    series: [
      "#257de0",
      "#f47230",
      "#00b894",
      "#f2a600",
      "#ee7fac",
      "#008a17",
      "#6a4ce2",
      "#ec4647",
    ],
    // Named colors that the server can ask for in a subplot 'color'.
    named: {
      neutral: "#c9ced4",
    },
    // Where to cut the (light to dark) heatmap color scales: low counts get
    // the light end, high counts the dark end.
    heatmapRamp: [0.1, 0.88],
  },
  dark: {
    page: "#0d0e10",
    surface: "#17191c",
    ink: "#e6e8eb",
    inkSecondary: "#9198a1",
    grid: "#23262a",
    axis: "#3a3f45",
    border: "#2a2e33",
    gcLine: "rgba(145, 152, 161, 0.22)",
    gcMark: "rgba(145, 152, 161, 0.7)",
    series: [
      "#338ced",
      "#e76624",
      "#00a888",
      "#d28e05",
      "#e24d8b",
      "#0aac23",
      "#9887ef",
      "#eb6263",
    ],
    named: {
      neutral: "#41464d",
    },
    // Reversed: on a dark surface, low counts recede and high counts glow.
    heatmapRamp: [0.78, 0.04],
  },
};

// Returns the color of the i-th series, or the one the server asked for.
export const seriesColor = (tokens, i, requested) => {
  if (requested) return tokens.named[requested] ?? requested;
  return tokens.series[i % tokens.series.length];
};

// Turns 'rgb(r,g,b)' or '#rrggbb' into [r, g, b].
const parseColor = (c) => {
  if (c.startsWith("#")) {
    const n = Number.parseInt(c.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  return c
    .match(/[\d.]+/g)
    .slice(0, 3)
    .map(Number);
};

export const withAlpha = (color, alpha) => {
  const [r, g, b] = parseColor(color);
  return `rgba(${r},${g},${b},${alpha})`;
};

// Returns the color at t ∈ [0, 1] of a colorscale, a list of [t, color].
const colorAt = (scale, t) => {
  for (let i = 1; i < scale.length; i++) {
    const [v1, c1] = scale[i];
    if (t <= v1 || i === scale.length - 1) {
      const [v0, c0] = scale[i - 1];
      const f = v1 === v0 ? 0 : Math.min(1, Math.max(0, (t - v0) / (v1 - v0)));
      const a = parseColor(c0);
      const b = parseColor(c1);
      return a.map((x, k) => Math.round(x + (b[k] - x) * f));
    }
  }
  return parseColor(scale[scale.length - 1][1]);
};

// Samples the [from, to] part of a colorscale into n RGB colors, as a lookup
// table of n*3 bytes. With from > to, the scale is reversed.
export const colorRamp = (scale, [from, to], n = 256) => {
  const lut = new Uint8ClampedArray(n * 3);
  for (let i = 0; i < n; i++) {
    const rgb = colorAt(scale, from + ((to - from) * i) / (n - 1));
    lut.set(rgb, i * 3);
  }
  return lut;
};

const pad2 = (n) => (n < 10 ? "0" : "") + n;

// Formats a timestamp (ms) as HH:MM:SS, in local time.
export const formatTime = (ms) => {
  const d = new Date(ms);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
};

// Returns the formatter of y axis ticks: SI prefixes, then the suffix (unit).
export const tickFormatter = (suffix = "") => {
  const si = format("~s");
  return (v) => (v === 0 ? "0" : si(v)) + suffix;
};

// Formats a number without a format: integers as is, others with 4
// significant digits.
const plainNumber = (v) =>
  Number.isInteger(v) ? String(v) : String(+v.toPrecision(4));

// Returns a function formatting values like the 'unitfmt' of a series: a
// template where %{y} or %{y:<d3-format>} stand for the value, such as
// '%{y:.4s}B'.
export const valueFormatter = (unitfmt) => {
  // Go sends "" for series without a format: a default parameter wouldn't apply.
  const template = unitfmt || "%{y}";
  const parts = [];
  const re = /%\{y(?::([^}]*))?\}/g;
  let last = 0;
  let m;
  while ((m = re.exec(template)) !== null) {
    parts.push(template.slice(last, m.index));
    parts.push(m[1] ? format(m[1]) : plainNumber);
    last = re.lastIndex;
  }
  parts.push(template.slice(last));

  return (v) => {
    if (v == null || Number.isNaN(v)) return "–";
    let s = "";
    for (const p of parts) s += typeof p === "string" ? p : p(v);
    return s;
  };
};
