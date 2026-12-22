Unreleased
==============
  * UI: time ranges show that duration of data whatever the send frequency (#235)
  * UI: draw plots with uPlot instead of Plotly:
    - ~10x smaller assets (160kB instead of 1.4MB)
    - much faster rendering, even with all plots visible
    - restyled plots, in light and dark themes
    - plots honor their own update frequency
    - legend: click to show/hide a series, double-click to only show that one
    - plot search also matches plot titles and names, user plots included
  * Add a 'user' plot category, shown when user plots are registered (#217)
  * Fix navbar crash when a user plot is registered (#217)
  * Reject nil custom time-series callbacks (#202)
  * Generate plot definitions from runtime/metrics metadata (#209)
  * Fix oversights and typos in plot definitions (#208)
  * UI: fixes proposed by SonarQube (#196)
  * Simplify docker release scripts (#197)
  * Bump dependencies (#195, #220)
  * Replace gorilla/websocket with coder/websocket; require Go 1.26 (#226)
  * Examples: various cleanups and library updates (#232)
  * Refuse WebSocket connections with 503 once the server is closed
  * Send a close frame (1001, going away) to clients when the server is closed
  * Drop clients that stop reading, after a 10s write timeout
  * UI: only reset the reconnection backoff once the server has sent data
  * Fix panics when using a zero-value Server without calling Register

v0.8.2 / 2026-08-29
==============
  * UI: reduce assets size by 40% (#185)
    - bump npm dependencies, Plotly v4
    - replace tippy with Bootstrap popovers
  * Bump go-internal

v0.8.1 / 2026-07-04
==============
  * Bump dependencies:
    - npm/vite (js)
    - npm dependencies (js)
    - _example/* (Go)

v0.8.0 / 2025-11-21
==============
  * UI/UX improvments:
    - performance/fluidity improvements
    - Alt+Click to show only the clicked category
    - add plot search/filter bar
    - fix visual glitches when resizing browser

v0.7.3 / 2025-11-18
==============
  * internal/plot: add goroutines plot for !go1.26 (#145)
  * Frontend rendering optimizations (#144)
  * Add go1.26 plots cleanup+finalizer queues (#143)
  * Add a bunch of other go1.26 plots (#142)
  * Add plots for Go 1.26 scheduler pause metrics (#140)

v0.7.2 / 2025-10-07
==============
  * Server zero value dont panic on register (#136)
  * Add zerovalue example

v0.7.1 / 2025-08-18
==============
  * _example: bump dependencies (#129)

v0.7.0 / 2025-07-26
==============
  * New plots showing new go1.22 runtime/metrics:
    + GC Memory Summary
    + CPU (Garbage Collector)
  * Frontend redesign/refactor:
    + Maximize plot button
    + plot category selector

v0.6.0 / 2023-10-08
==============
  * New plots showing new go1.20/go1.21 runtime/metrics: (#111)
    + GC Cycles
    + GC Scan
    + Memory classes
    + CPU classes
    + Mutex wait
  * Users can now add their own plots (#111)
  * Add light/dark mode selector (#108)

v0.5.2 / 2023-03-29
==============
  * Ensure all files have a correct Content-Type (#106)

v0.5.1 / 2022-09-30
==============
  * Fix UI on Firefox (#83)

v0.5.0 / 2022-09-05
==============
  * Switch to runtime/metrics as source, major refactor (#75)
    + New heatmap UI component
    + Dynamic plots definition based on server side generated config
    + Add many new plots (scheduler latency, scheduling events, and more)
    + Add play/pause switch button
    + Add show/hide GC events switch button
    + Add time range selector (1m, 5m, 10m)
  * Switch javascript code to ES6 (#65)
  * Build and test all examples (#63)

v0.4.1 / 2021-12-12
==============
  * Assets are `go:embed`ed, so the minimum go version is now go1.16 (#55)
  * Polishing (README, small UI improvements) (#54)
  * Small ui improvements: link to go.dev rather than golang.org

v0.4.0 / 2021-05-08
==================

  * Auto-reconnect to new server from GUI after closed websocket connection (#49)
  * Reorganize examples (#51)
  * Make `IndexAtRoot` returns an `http.HandlerFunc` instead of `http.Handler` (#52)

v0.3.0 / 2021-02-14
==================

  * Enable 'save as png' button on plots (#44)

v0.2.2 / 2020-12-13
==================

  * Use Go Modules for 'github.com/gorilla/websocket' (#39)
  * Support custom frequency (#37)
  * Added fixed go-chi example (#38)
  * `_example`: add echo (#22)
  * `_example`: add gin example (#34)
  * ci: track coverage
  * RegisterDefault returns an error now
  * Ensure send frequency is a strictly positive integer
  * Don't log if we can't upgrade to websocket
  * `_example`_example: add chi router (#38)
  * `_example`_example: change structure to have one example per directory

v0.2.1 / 2020-10-29
===================

  * Fix websocket handler now working with https (#25)

v0.2.0 / 2020-10-25
===================

  * `Register` now accepts options (functional options API) (#20)
    + `Root` allows to root statsviz at a path different than `/debug/statsviz`
    + `SendFrequency` allows to set the frequency at which stats are emitted.

v0.1.1 / 2020-10-12
===================

  * Do not leak timer in sendStats

v0.1.0 / 2020-10-10
===================

  * First released version
