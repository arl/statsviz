import { state, drawPlots } from "./app.js";
import { updateVisibility } from "./nav.js";
import { Popover } from "bootstrap";

export const toggleMaximize = (clicked) => {
  if (clicked.isMaximized()) {
    // Restore plots visibility based on current filters.
    updateVisibility();
    clicked.minimize();
  } else {
    // Hide all plots except the clicked one.
    state.plotMgr.plots.forEach((p) => {
      if (p !== clicked) p.setVisible(false);
    });
    clicked.maximize();
  }

  drawPlots(true);
};

export const showPlotInfo = (button, content) => {
  const popover = Popover.getOrCreateInstance(button, {
    html: true,
    trigger: "focus",
    placement: "bottom",
    container: "body",
    customClass: "plot-info-popover",
    content,
  });
  // Some browsers don't focus buttons on click, and the popover hides on blur.
  button.focus();
  popover.show();
};
