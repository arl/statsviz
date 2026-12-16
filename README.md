<div align="center">
 <a href="https://github.com/arl/statsviz" title="Statsviz's Github repository.">
    <img src="https://raw.githubusercontent.com/arl/statsviz/readme-docs/logo.png?sanitize=true" width="100" height="auto"/>
 </a>
<br>
<br>
<br>

<p align="center">
  <a href="https://pkg.go.dev/github.com/arl/statsviz" title="Statsviz on pkg.go.dev">
    <img src="https://pkg.go.dev/badge/github.com/arl/statsviz" alt="Go Reference">
  </a>
  <a href="https://img.shields.io/github/tag/arl/statsviz.svg" title="Latest tag">
    <img src="https://img.shields.io/github/tag/arl/statsviz.svg" alt="Latest tag">
  </a>
  <a href="https://awesome.re/mentioned-badge.svg" title="Mentioned in Awesome Go">
    <img src="https://awesome.re/mentioned-badge.svg" alt="Mentioned in Awesome Go">
  </a>
</p>
<p align="center">
  <a href="https://github.com/arl/statsviz/actions">
    <img src="https://github.com/arl/statsviz/workflows/Tests-linux/badge.svg" alt="Linux CI">
  </a>
  <a href="https://github.com/arl/statsviz/actions">
    <img src="https://github.com/arl/statsviz/workflows/Tests-others/badge.svg" alt="Others CI">
  </a>
  <a href="https://codecov.io/gh/arl/statsviz">
    <img src="https://codecov.io/gh/arl/statsviz/branch/main/graph/badge.svg" alt="Codecov">
  </a>
</p>

</div>

# Statsviz


Visualize real time plots of your Go program [runtime/metrics](https://pkg.go.dev/runtime/metrics) including heap, objects, goroutines, GC pauses, scheduler and more.

<div align="center">
<img alt="statsviz ui, light theme" width="400px" height="auto" src="https://github.com/arl/statsviz/raw/readme-docs/screenshots/window-light.png">
<img alt="statsviz ui, dark theme" width="400px" height="auto" src="https://github.com/arl/statsviz/raw/readme-docs/screenshots/window-dark.png">
</div>


- [Statsviz](#statsviz)
  - [Install](#install)
  - [Usage](#usage)
  - [Examples](#examples)
  - [How Does That Work?](#how-does-that-work)
  - [Documentation](#documentation)
    - [Go API](#go-api)
    - [Web User Interface](#web-user-interface)
    - [Plots](#plots)
    - [User Plots](#user-plots)
  - [Questions / Troubleshooting](#questions--troubleshooting)
  - [Contributing](#contributing)
  - [Changelog](#changelog)
  - [License: MIT](#license-mit)

## Install

Get the latest version:

```
go get github.com/arl/statsviz@latest
```


## Usage

Register `Statsviz` HTTP handlers with your application `http.ServeMux`.

```go
mux := http.NewServeMux()
statsviz.Register(mux)

go func() {
    log.Println(http.ListenAndServe("localhost:8080", mux))
}()
```

Open your browser at http://localhost:8080/debug/statsviz


## Examples

If you check any of the boxes below:
  - [ ] you use some HTTP framework
  - [ ] you want Statsviz to be located at `/my/path/to/statsviz` rather than `/debug/statsviz`
  - [ ] you want Statsviz under `https://` rather than `http://`
  - [ ] you want Statsviz behind some middleware

Then you should call `statsviz.NewServer()` (with or without options depending on your use case) in order to access the `Index()` and `Ws()` methods.

```go
srv, err := statsviz.NewServer(); // Create server or handle error
if err != nil { /* handle error */ }

// Do something with the handlers.
srv.Index()     // UI (dashboard) handler func
srv.Ws()        // Websocket handler func
```

Examples for the following cases, and more, are found in the [\_example](./_example/README.md) directory:

- use of `http.DefaultServeMux` or your own `http.ServeMux`
- wrap HTTP handler behind a middleware
- register the web page at `/foo/bar` instead of `/debug/statsviz`
- use `https://` rather than `http://`
- register Statsviz handlers with various Go HTTP libraries/frameworks:
  - [echo](https://github.com/labstack/echo/)
  - [fasthttp](https://github.com/valyala/fasthttp)
  - [fiber](https://github.com/gofiber/fiber/)
  - [gin](https://github.com/gin-gonic/gin)
  - and many others thanks to many contributors!


## How Does That Work?

Statsviz is made of two parts:

- The `Ws` serves a Websocket endpoint. When a client connects, your program's [runtime/metrics](https://pkg.go.dev/runtime/metrics) are sent to the browser, once per second, via the websocket connection.

- the `Index` http handler serves Statsviz user interface at `/debug/statsviz` at the address served by your program. When served, the UI connects to the Websocket endpoint and starts receiving data points.


## Documentation


### Go API

Check out the API reference on [pkg.go.dev](https://pkg.go.dev/github.com/arl/statsviz#section-documentation).

### Web User Interface


#### Top Bar

<img alt="webui-annotated" src="https://github.com/arl/statsviz/raw/readme-docs/screenshots/webui-annotated.png">

##### Category Selector

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://github.com/arl/statsviz/raw/readme-docs/screenshots/menu-categories-dark.png">
  <img height="32" alt="menu-categories" src="https://github.com/arl/statsviz/raw/readme-docs/screenshots/menu-categories-light.png">
</picture>

Each plot belongs to one or more categories. The category selector allows you to filter the visible plots by categories.
Alt+Click on a category to show only that one.

##### Search

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://github.com/arl/statsviz/raw/readme-docs/screenshots/menu-search-dark.png">
  <img height="32" alt="menu-search" src="https://github.com/arl/statsviz/raw/readme-docs/screenshots/menu-search-light.png">
</picture>

Only show the plots whose title or name contains the typed text, or that show a [runtime/metrics](https://pkg.go.dev/runtime/metrics#hdr-Supported_metrics) metric whose name contains it (for example `heap` or `/sched/`). Case is ignored.

##### Visible Time Range

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://github.com/arl/statsviz/raw/readme-docs/screenshots/menu-timerange-dark.png">
  <img height="32" alt="menu-timerange" src="https://github.com/arl/statsviz/raw/readme-docs/screenshots/menu-timerange-light.png">
</picture>

Use the time range selector to define the visualized time span.

##### Show/Hide GC events

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://github.com/arl/statsviz/raw/readme-docs/screenshots/menu-gc-events-dark.png">
  <img height="32" alt="menu-gc-events" src="https://github.com/arl/statsviz/raw/readme-docs/screenshots/menu-gc-events-light.png">
</picture>

Show or hide the vertical lines representing garbage collection events.

##### Pause updates

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://github.com/arl/statsviz/raw/readme-docs/screenshots/menu-play-dark.png">
  <img height="32" alt="menu-play" src="https://github.com/arl/statsviz/raw/readme-docs/screenshots/menu-play-light.png">
</picture>

Pause or resume the plot updates.


#### Plot Controls

<img alt="plot-controls-annotated" src="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plot-controls-annotated.png">

 - Hover a plot to see the values at that time.
 - Click a series in the legend to show or hide it, double-click it to only show that series (double-click again to show them all).
 - Use the buttons on the top right of each plot to download it as a PNG image, show information about the plot and the metrics it shows, or maximize it.


### Plots

Which plots are visible depends on:
 - your Go version, since some plots are only available in newer versions.
 - what plot categories are currently selected. By default all plots are shown.

#### CGO Calls

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/dark/cgo.png">
  <img width="50%" alt="cgo" src="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/light/cgo.png">
</picture>

#### CPU (Garbage Collector)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/dark/cpu-gc.png">
  <img width="50%" alt="cpu-gc" src="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/light/cpu-gc.png">
</picture>

#### CPU (Overall)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/dark/cpu-overall.png">
  <img width="50%" alt="cpu-overall" src="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/light/cpu-overall.png">
</picture>

#### CPU (Scavenger)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/dark/cpu-scavenger.png">
  <img width="50%" alt="cpu-scavenger" src="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/light/cpu-scavenger.png">
</picture>

#### GC Memory Summary

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/dark/garbage-collection.png">
  <img width="50%" alt="garbage-collection" src="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/light/garbage-collection.png">
</picture>

#### GC Cleanups Queue

Requires Go 1.26 or later.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/dark/gc-cleanups.png">
  <img width="50%" alt="gc-cleanups" src="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/light/gc-cleanups.png">
</picture>

#### Completed GC Cycles

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/dark/gc-cycles.png">
  <img width="50%" alt="gc-cycles" src="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/light/gc-cycles.png">
</picture>

#### GC Finalizers Queue

Requires Go 1.26 or later.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/dark/gc-finalizers.png">
  <img width="50%" alt="gc-finalizers" src="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/light/gc-finalizers.png">
</picture>

#### GC Scan

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/dark/gc-scan.png">
  <img width="50%" alt="gc-scan" src="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/light/gc-scan.png">
</picture>

#### Goroutines Stack Starting Size

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/dark/gc-stack-size.png">
  <img width="50%" alt="gc-stack-size" src="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/light/gc-stack-size.png">
</picture>

#### Goroutines

Before Go 1.26, only shows the number of goroutines.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/dark/goroutines.png">
  <img width="50%" alt="goroutines" src="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/light/goroutines.png">
</picture>

#### Heap Allocation & Free Rates

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/dark/alloc-free-rate.png">
  <img width="50%" alt="alloc-free-rate" src="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/light/alloc-free-rate.png">
</picture>

#### Heap (Details)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/dark/heap-details.png">
  <img width="50%" alt="heap-details" src="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/light/heap-details.png">
</picture>

#### Live Bytes in Heap

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/dark/live-bytes.png">
  <img width="50%" alt="live-bytes" src="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/light/live-bytes.png">
</picture>

#### Live Objects in Heap

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/dark/live-objects.png">
  <img width="50%" alt="live-objects" src="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/light/live-objects.png">
</picture>

#### Memory Classes

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/dark/memory-classes.png">
  <img width="50%" alt="memory-classes" src="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/light/memory-classes.png">
</picture>

#### MSpan/MCache

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/dark/mspan-mcache.png">
  <img width="50%" alt="mspan-mcache" src="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/light/mspan-mcache.png">
</picture>

#### Mutex Wait Time

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/dark/mutex-wait.png">
  <img width="50%" alt="mutex-wait" src="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/light/mutex-wait.png">
</picture>

#### Time Goroutines Spend in 'Runnable' State

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/dark/runnable-time.png">
  <img width="50%" alt="runnable-time" src="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/light/runnable-time.png">
</picture>

#### Size Classes

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/dark/size-classes.png">
  <img width="50%" alt="size-classes" src="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/light/size-classes.png">
</picture>

#### Stop-the-world Stopping Latencies (GC)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/dark/stopping-pauses-gc.png">
  <img width="50%" alt="stopping-pauses-gc" src="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/light/stopping-pauses-gc.png">
</picture>

#### Stop-the-world Stopping Latencies (Other)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/dark/stopping-pauses-other.png">
  <img width="50%" alt="stopping-pauses-other" src="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/light/stopping-pauses-other.png">
</picture>

#### Threads

Requires Go 1.26 or later.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/dark/threads.png">
  <img width="50%" alt="threads" src="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/light/threads.png">
</picture>

#### Stop-the-world Pause Latencies (Total)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/dark/total-pauses-gc.png">
  <img width="50%" alt="total-pauses-gc" src="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/light/total-pauses-gc.png">
</picture>

#### Stop-the-world Pause Latencies (Other)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/dark/total-pauses-other.png">
  <img width="50%" alt="total-pauses-other" src="https://github.com/arl/statsviz/raw/readme-docs/screenshots/plots/light/total-pauses-other.png">
</picture>


### User Plots

Since `v0.6` you can add your own plots to Statsviz dashboard, in order to easily
visualize your application metrics next to runtime metrics.

Please see the [userplots example](_example/userplots/main.go).


## Questions / Troubleshooting

Either use GitHub's [discussions](https://github.com/arl/statsviz/discussions) or come to say hi and ask a live question on [#statsviz channel on Gopher's slack](https://gophers.slack.com/archives/C043DU4NZ9D).

## Contributing

Please use [issues](https://github.com/arl/statsviz/issues/new/choose) for bugs and feature requests.  
Pull-requests are always welcome!  
More details in [CONTRIBUTING.md](CONTRIBUTING.md).

## Changelog

See [CHANGELOG.md](./CHANGELOG.md).

## License: MIT

See [LICENSE](LICENSE)
