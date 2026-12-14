package plot

import (
	"bytes"
	"math"
	"strings"
	"testing"
)

func Test_hasDuplicatePlotNames(t *testing.T) {
	tests := []struct {
		name  string
		plots []UserPlot
		want  string
	}{
		{
			"nil",
			nil,
			"",
		},
		{
			"empty",
			[]UserPlot{},
			"",
		},
		{
			"single scatter",
			[]UserPlot{
				{Scatter: &ScatterUserPlot{Plot: Scatter{Name: "a"}}},
			},
			"",
		},
		{
			"single heatmap",
			[]UserPlot{
				{Heatmap: &HeatmapUserPlot{Plot: Heatmap{Name: "a"}}},
			},
			"",
		},
		{
			"two scatter",
			[]UserPlot{
				{Scatter: &ScatterUserPlot{Plot: Scatter{Name: "a"}}},
				{Heatmap: &HeatmapUserPlot{Plot: Heatmap{Name: "b"}}},
				{Scatter: &ScatterUserPlot{Plot: Scatter{Name: "a"}}},
			},
			"a",
		},
		{
			"two heatmap",
			[]UserPlot{
				{Heatmap: &HeatmapUserPlot{Plot: Heatmap{Name: "a"}}},
				{Scatter: &ScatterUserPlot{Plot: Scatter{Name: "b"}}},
				{Heatmap: &HeatmapUserPlot{Plot: Heatmap{Name: "a"}}},
			},
			"a",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := hasDuplicatePlotNames(tt.plots); got != tt.want {
				t.Errorf("hasDuplicatePlotNames() = %q, want %q", got, tt.want)
			}
		})
	}
}

// A user plot can return a value JSON cannot carry. The page must get an
// error rather than a series it cannot read (#123).
func TestWriteToRejectsValuesJSONCannotCarry(t *testing.T) {
	for name, value := range map[string]float64{
		"NaN":               math.NaN(),
		"positive infinity": math.Inf(1),
		"negative infinity": math.Inf(-1),
	} {
		t.Run(name, func(t *testing.T) {
			pl, err := NewList([]UserPlot{{
				Scatter: &ScatterUserPlot{
					Plot:  Scatter{Name: "bad"},
					Funcs: []func() float64{func() float64 { return value }},
				},
			}})
			if err != nil {
				t.Fatalf("NewList() error = %v", err)
			}

			var buf bytes.Buffer
			if _, err := pl.WriteTo(&buf); err == nil {
				t.Fatalf("WriteTo() wrote %q, want an error", buf.String())
			} else if !strings.Contains(err.Error(), "json") {
				t.Errorf("WriteTo() error = %v, want it to name the JSON failure", err)
			}
		})
	}
}
