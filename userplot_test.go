package statsviz

import (
	"errors"
	"slices"
	"testing"

	"github.com/arl/statsviz/internal/plot"
)

func TestTimeSeriesPlotConfigBuildTagsUserPlot(t *testing.T) {
	userPlot, err := (TimeSeriesPlotConfig{
		Name: "custom",
		Series: []TimeSeries{{
			Name:     "value",
			GetValue: func() float64 { return 0 },
		}},
	}).Build()
	if err != nil {
		t.Fatalf("Build() returned err = %v", err)
	}

	if !slices.Contains(userPlot.timeseries.Plot.Tags, plot.TagUser) {
		t.Fatalf("Build() tags = %v, want %q tag", userPlot.timeseries.Plot.Tags, plot.TagUser)
	}
}

func TestTimeSeriesPlotConfigErrors(t *testing.T) {
	t.Run("empty name", func(t *testing.T) {
		tsb := TimeSeriesPlotConfig{}
		if _, err := tsb.Build(); !errors.Is(err, ErrEmptyPlotName) {
			t.Errorf("Build() returned err = %v, want %v", err, ErrEmptyPlotName)
		}
	})
	t.Run("reserved name", func(t *testing.T) {
		tsb := TimeSeriesPlotConfig{Name: "timestamp"}
		var target ErrReservedPlotName
		if _, err := tsb.Build(); !errors.As(err, &target) {
			t.Errorf("Build() returned err = %v, want %v", err, target)
		}
	})
	t.Run("missing value function", func(t *testing.T) {
		config := TimeSeriesPlotConfig{
			Name:   "some name",
			Series: []TimeSeries{{Name: "some series"}},
		}
		if _, err := config.Build(); err == nil {
			t.Error("Build() accepted a time series without a GetValue function")
		}
	})
	t.Run("no time series", func(t *testing.T) {
		tsb := TimeSeriesPlotConfig{Name: "some name"}
		if _, err := tsb.Build(); !errors.Is(err, ErrNoTimeSeries) {
			t.Errorf("Build() returned err = %v, want %v", err, ErrEmptyPlotName)
		}
	})
}
