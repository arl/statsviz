import * as ui from "./ui.js";
import Plotly from "plotly.js-cartesian-dist";
import { formatFunction } from "./utils.js";

export const defaultPlotHeight = 480;

// Same stack as Bootstrap, so that plots and navbar share one typeface.
const fontFamily =
  'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

// Design tokens, one set per theme. Everything the plots draw takes its color
// from here, so a theme switch only has to rebuild layouts and traces.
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

// Returns the color at t ∈ [0, 1] of a Plotly colorscale.
const colorAt = (scale, t) => {
  for (let i = 1; i < scale.length; i++) {
    const [v1, c1] = scale[i];
    if (t <= v1 || i === scale.length - 1) {
      const [v0, c0] = scale[i - 1];
      const f = v1 === v0 ? 0 : Math.min(1, Math.max(0, (t - v0) / (v1 - v0)));
      const a = parseColor(c0);
      const b = parseColor(c1);
      const mix = a.map((x, k) => Math.round(x + (b[k] - x) * f));
      return `rgb(${mix.join(",")})`;
    }
  }
  return scale[scale.length - 1][1];
};

// Resamples the [from, to] part of a colorscale. With from > to, the scale is
// reversed.
export const themedColorscale = (scale, [from, to], steps = 9) => {
  const out = [];
  for (let i = 0; i < steps; i++) {
    const f = i / (steps - 1);
    out.push([f, colorAt(scale, from + (to - from) * f)]);
  }
  return out;
};

const axisCommon = (tokens) => ({
  color: tokens.inkSecondary,
  gridcolor: tokens.grid,
  linecolor: tokens.axis,
  zerolinecolor: tokens.axis,
  tickfont: { size: 11, color: tokens.inkSecondary },
  ticks: "",
  fixedrange: true,
});

export const newConfigObject = (cfg, isMaximized) => {
  return {
    responsive: isMaximized,
    displaylogo: false,
    displayModeBar: true,
    modeBarButtonsToRemove: [
      "2D",
      "zoom2d",
      "pan2d",
      "select2d",
      "lasso2d",
      "zoomIn2d",
      "zoomOut2d",
      "autoScale2d",
      "resetScale2d",
      "toggleSpikelines",
      "sendChartToCloud",
    ],
    modeBarButtonsToAdd: [
      {
        name: "info",
        title: "Plot info",
        icon: Plotly.Icons.question,
        click: ui.onClickPlotInfo,
      },
      {
        name: isMaximized ? "minimize" : "maximize",
        icon: isMaximized ? Plotly.Icons.zoom_minus : Plotly.Icons.zoom_plus,
        click: ui.onClickPlotMaximize(cfg),
      },
    ],
    toImageButtonOptions: {
      format: "png",
      filename: cfg.name,
      scale: 2,
    },
  };
};

const copyArrayOrNull = (o) => {
  return (Array.isArray(o) && [...o]) || null;
};

export const newLayoutObject = (cfg, isMaximized, tokens) => {
  const isHeatmap = cfg.type === "heatmap";
  const layout = {
    title: {
      text: cfg.title,
      font: { family: fontFamily, size: 14, weight: 600, color: tokens.ink },
      x: 0,
      xref: "container",
      xanchor: "left",
      y: 1,
      yref: "container",
      yanchor: "top",
      pad: { l: 16, t: 14 },
    },
    margin: {
      t: 48,
      r: 20,
      l: 60,
      b: isHeatmap ? 52 : 0,
    },
    paper_bgcolor: tokens.surface,
    plot_bgcolor: tokens.surface,
    font: { family: fontFamily, size: 12, color: tokens.inkSecondary },
    hovermode: isHeatmap ? "closest" : "x unified",
    hoverlabel: {
      bgcolor: tokens.surface,
      bordercolor: tokens.border,
      font: { family: fontFamily, size: 12, color: tokens.ink },
    },
    modebar: {
      bgcolor: "rgba(0,0,0,0)",
      color: tokens.inkSecondary,
      activecolor: tokens.ink,
    },
    barmode: cfg.layout.barmode,
    bargap: 0.2,
    barcornerradius: 2,
    xaxis: {
      ...axisCommon(tokens),
      type: "date",
      autorange: false,
      tickformat: "%H:%M:%S",
      hoverformat: "%H:%M:%S",
      showgrid: false,
      // A crosshair follows the mouse, the unified hover box lists the
      // values of all series at that time.
      showspikes: !isHeatmap,
      spikemode: "across",
      spikesnap: "cursor",
      spikedash: "solid",
      spikethickness: 1,
      spikecolor: tokens.axis,
    },
    yaxis: {
      ...axisCommon(tokens),
      tickmode: cfg.layout.yaxis.tickmode,
      ticktext: copyArrayOrNull(cfg.layout.yaxis.ticktext),
      tickvals: copyArrayOrNull(cfg.layout.yaxis.tickvals),
      title: {
        text: cfg.layout.yaxis.title,
        font: { size: 11, color: tokens.inkSecondary },
        standoff: 8,
      },
      rangemode: cfg.layout.yaxis.integer ? "tozero" : "normal",
      tickformat: "s",
      ticksuffix: cfg.layout.yaxis.ticksuffix,
      minexponent: 3,
      showexponent: "all",
      exponentformat: "SI",
      showticksuffix: "yes",
      separatethousands: false,
      showgrid: !isHeatmap,
      zeroline: !isHeatmap,
    },
    showlegend: true,
    legend: {
      orientation: "h",
      traceorder: "normal",
      xanchor: "center",
      x: 0.5,
      y: -0.06,
      font: { size: 11, color: tokens.inkSecondary },
    },
  };

  if (layout.yaxis.tickmode == "array") {
    // Format yaxis ticks
    const formatYUnit = formatFunction(cfg.hover.yunit);
    for (let i = 0; i < layout.yaxis.ticktext.length; i++) {
      layout.yaxis.ticktext[i] = formatYUnit(layout.yaxis.ticktext[i]);
    }
  }

  return layout;
};
