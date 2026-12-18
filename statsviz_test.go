package statsviz

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"

	"github.com/arl/statsviz/internal/static"
)

func testIndex(t *testing.T, f http.Handler, url string) {
	t.Helper()

	req := httptest.NewRequest("GET", url, nil)
	w := httptest.NewRecorder()
	f.ServeHTTP(w, req)

	resp := w.Result()
	httpindex, _ := io.ReadAll(resp.Body)

	if resp.StatusCode != http.StatusOK {
		t.Errorf("http status %v, want %v", resp.StatusCode, http.StatusOK)
	}

	if resp.Header.Get("Content-Type") != "text/html; charset=utf-8" {
		t.Errorf("header[Content-Type] %s, want %s", resp.Header.Get("Content-Type"), "text/html; charset=utf-8")
	}

	fhtml, err := static.Assets().Open("index.html")
	if err != nil {
		t.Fatalf("couldn't read index.html from assets Fs: %v", err)
	}
	fsindex, _ := io.ReadAll(fhtml)

	if !bytes.Equal(fsindex, httpindex) {
		t.Errorf("read body is not that of index.html from assets")
	}
}

func newServer(tb testing.TB, opts ...Option) *Server {
	tb.Helper()

	srv, err := NewServer(opts...)
	if err != nil {
		tb.Fatal(err)
	}
	return srv
}

func TestIndex(t *testing.T) {
	t.Parallel()

	srv := newServer(t)
	testIndex(t, srv.Index(), "http://example.com/debug/statsviz/")
}

func TestRoot(t *testing.T) {
	t.Parallel()

	testIndex(t, newServer(t, Root("/debug/")).Index(), "http://example.com/debug/")
	testIndex(t, newServer(t, Root("/debug")).Index(), "http://example.com/debug/")
	testIndex(t, newServer(t, Root("/")).Index(), "http://example.com/")
	testIndex(t, newServer(t, Root("/test/")).Index(), "http://example.com/test/")
}

func testWs(t *testing.T, f http.Handler, URL string) {
	t.Helper()

	s := httptest.NewServer(f)
	defer s.Close()

	// Build a "ws://" url using the httptest server URL and the URL argument.
	u1, err := url.Parse(s.URL)
	if err != nil {
		t.Fatal(err)
	}
	u2, err := url.Parse(URL)
	if err != nil {
		t.Fatal(err)
	}

	u1.Scheme = "ws"
	u1.Path = u2.Path

	// Connect to the server
	ctx := t.Context()
	ws, _, err := websocket.Dial(ctx, u1.String(), nil)
	if err != nil {
		t.Fatalf("%v", err)
	}
	defer ws.CloseNow()
	ws.SetReadLimit(-1)

	// First message is the plots configuration.
	var cfg map[string]any
	if err := wsjson.Read(ctx, ws, &cfg); err != nil {
		t.Fatalf("failed reading json from websocket: %v", err)
	}
	if cfg["event"] != "config" {
		t.Errorf("first event = %v, want %q", cfg["event"], "config")
	}

	// Check the content of 2 consecutive payloads.
	for range 2 {
		// Verifies that we've received:
		// - 1 time series (cgo)
		// - 1 heatmap (sizeClasses).
		var msg struct {
			Event string `json:"event"`
			Data  struct {
				Series struct {
					CGo         []uint64 `json:"cgo"`
					SizeClasses []uint64 `json:"size-classes"`
				} `json:"series"`
			} `json:"data"`
		}

		if err := wsjson.Read(ctx, ws, &msg); err != nil {
			t.Fatalf("failed reading json from websocket: %v", err)
		}

		// The time series must have one and only one element
		if len(msg.Data.Series.CGo) != 1 {
			t.Errorf("len(cgo) = %d, want 1", len(msg.Data.Series.CGo))
		}
		// Heatmaps should have many elements, check that there's more than one.
		if len(msg.Data.Series.SizeClasses) <= 1 {
			t.Errorf("len(sizeClasses) = %d, want > 1", len(msg.Data.Series.SizeClasses))
		}
	}

	if err := ws.Close(websocket.StatusNormalClosure, ""); err != nil {
		t.Fatalf("failed closing websocket: %v", err)
	}
}

func TestWsCantUpgrade(t *testing.T) {
	url := "http://example.com/debug/statsviz/ws"

	req := httptest.NewRequest("GET", url, nil)
	w := httptest.NewRecorder()
	srv := newServer(t)
	defer srv.Close()
	srv.Ws()(w, req)

	if w.Result().StatusCode != http.StatusUpgradeRequired {
		t.Errorf("responded %v to %q with non-websocket-upgradable conn, want %v", w.Result().StatusCode, url, http.StatusUpgradeRequired)
	}
}

func TestWsOriginRejected(t *testing.T) {
	if wsAcceptOptions().InsecureSkipVerify {
		t.Skip("STATSVIZ_DEBUG disables origin verification")
	}

	srv := newServer(t)
	defer srv.Close()

	s := httptest.NewServer(srv.Ws())
	defer s.Close()

	u, err := url.Parse(s.URL)
	if err != nil {
		t.Fatal(err)
	}
	u.Scheme = "ws"

	_, resp, err := websocket.Dial(t.Context(), u.String(), &websocket.DialOptions{
		HTTPHeader: http.Header{"Origin": {"http://evil.example.com"}},
	})
	if err == nil {
		t.Fatal("expected cross-origin dial to fail")
	}
	if resp == nil || resp.StatusCode != http.StatusForbidden {
		t.Fatalf("cross-origin dial response = %v, want %v", resp, http.StatusForbidden)
	}
}

func TestWsDebug(t *testing.T) {
	t.Setenv("STATSVIZ_DEBUG", "1")

	opts, dbg := loadAcceptOptions()
	if !dbg || !opts.InsecureSkipVerify {
		t.Fatalf("loadAcceptOptions() = (%+v, %v), want InsecureSkipVerify=true, true", opts, dbg)
	}

	prev := debug.Swap(dbg)
	defer debug.Store(prev)
	dbglog("debug logging enabled")

	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ws, err := websocket.Accept(w, r, opts)
		if err != nil {
			t.Errorf("Accept() error = %v", err)
			return
		}
		ws.Close(websocket.StatusNormalClosure, "")
	}))
	defer s.Close()

	u, err := url.Parse(s.URL)
	if err != nil {
		t.Fatal(err)
	}
	u.Scheme = "ws"

	ws, _, err := websocket.Dial(t.Context(), u.String(), &websocket.DialOptions{
		HTTPHeader: http.Header{"Origin": {"http://cross-origin.example.com"}},
	})
	if err != nil {
		t.Fatalf("cross-origin dial with debug options failed: %v", err)
	}
	ws.CloseNow()
}

func TestWsControlAndLifecycle(t *testing.T) {
	t.Parallel()

	t.Run("ping-and-client-close", func(t *testing.T) {
		t.Parallel()

		srv := newServer(t, SendFrequency(20*time.Millisecond))
		defer srv.Close()

		s := httptest.NewServer(srv.Ws())
		defer s.Close()

		u, err := url.Parse(s.URL)
		if err != nil {
			t.Fatal(err)
		}
		u.Scheme = "ws"

		ctx := t.Context()
		ws, _, err := websocket.Dial(ctx, u.String(), nil)
		if err != nil {
			t.Fatal(err)
		}
		defer ws.CloseNow()
		ws.SetReadLimit(-1)

		var cfg map[string]any
		if err := wsjson.Read(ctx, ws, &cfg); err != nil {
			t.Fatalf("failed reading config: %v", err)
		}

		// Ping requires a concurrent reader to consume frames (including the pong).
		readDone := make(chan error, 1)
		go func() {
			for {
				var msg map[string]any
				if err := wsjson.Read(ctx, ws, &msg); err != nil {
					readDone <- err
					return
				}
			}
		}()

		if err := ws.Ping(ctx); err != nil {
			t.Fatalf("ping failed: %v", err)
		}

		if err := ws.Close(websocket.StatusNormalClosure, "bye"); err != nil {
			t.Fatalf("close failed: %v", err)
		}
		if err := <-readDone; websocket.CloseStatus(err) != websocket.StatusNormalClosure {
			t.Fatalf("reader err = %v, want close status %v", err, websocket.StatusNormalClosure)
		}

		waitClientsCount(t, srv.clients, 0)
	})

	t.Run("unexpected-client-message", func(t *testing.T) {
		t.Parallel()

		srv := newServer(t, SendFrequency(time.Hour))
		defer srv.Close()

		s := httptest.NewServer(srv.Ws())
		defer s.Close()

		u, err := url.Parse(s.URL)
		if err != nil {
			t.Fatal(err)
		}
		u.Scheme = "ws"

		ctx := t.Context()
		ws, _, err := websocket.Dial(ctx, u.String(), nil)
		if err != nil {
			t.Fatal(err)
		}
		defer ws.CloseNow()
		ws.SetReadLimit(-1)

		var cfg map[string]any
		if err := wsjson.Read(ctx, ws, &cfg); err != nil {
			t.Fatalf("failed reading config: %v", err)
		}

		if err := ws.Write(ctx, websocket.MessageText, []byte("unexpected")); err != nil {
			t.Fatalf("write failed: %v", err)
		}

		_, _, err = ws.Read(ctx)
		if got := websocket.CloseStatus(err); got != websocket.StatusPolicyViolation {
			t.Fatalf("close status = %v (err=%v), want %v", got, err, websocket.StatusPolicyViolation)
		}

		waitClientsCount(t, srv.clients, 0)
	})

	t.Run("server-close", func(t *testing.T) {
		t.Parallel()

		srv := newServer(t, SendFrequency(time.Hour))
		defer srv.Close()

		s := httptest.NewServer(srv.Ws())
		defer s.Close()

		u, err := url.Parse(s.URL)
		if err != nil {
			t.Fatal(err)
		}
		u.Scheme = "ws"

		ctx := t.Context()
		ws, _, err := websocket.Dial(ctx, u.String(), nil)
		if err != nil {
			t.Fatal(err)
		}
		defer ws.CloseNow()
		ws.SetReadLimit(-1)

		var cfg map[string]any
		if err := wsjson.Read(ctx, ws, &cfg); err != nil {
			t.Fatalf("failed reading config: %v", err)
		}

		srv.Close()

		_, _, err = ws.Read(ctx)
		if err == nil || errors.Is(err, context.Canceled) {
			t.Fatalf("expected connection close error after server close, got %v", err)
		}

		waitClientsCount(t, srv.clients, 0)
	})

	t.Run("add-after-server-close", func(t *testing.T) {
		t.Parallel()

		srv := newServer(t, SendFrequency(time.Hour))
		srv.Close()

		s := httptest.NewServer(srv.Ws())
		defer s.Close()

		u, err := url.Parse(s.URL)
		if err != nil {
			t.Fatal(err)
		}
		u.Scheme = "ws"

		ctx := t.Context()
		ws, _, err := websocket.Dial(ctx, u.String(), nil)
		if err != nil {
			t.Fatal(err)
		}
		defer ws.CloseNow()

		_, _, err = ws.Read(ctx)
		if err == nil || errors.Is(err, context.Canceled) {
			t.Fatalf("expected connection close error when server already closed, got %v", err)
		}

		waitClientsCount(t, srv.clients, 0)
	})

	t.Run("write-error", func(t *testing.T) {
		t.Parallel()

		srv := newServer(t, SendFrequency(time.Hour))
		defer srv.Close()

		baseListener, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		var failWrite atomic.Bool
		s := httptest.NewUnstartedServer(srv.Ws())
		s.Listener = &writeFailListener{Listener: baseListener, failWrite: &failWrite}
		s.Start()
		defer s.Close()

		u, err := url.Parse(s.URL)
		if err != nil {
			t.Fatal(err)
		}
		u.Scheme = "ws"

		ctx := t.Context()
		ws, _, err := websocket.Dial(ctx, u.String(), nil)
		if err != nil {
			t.Fatal(err)
		}
		defer ws.CloseNow()
		ws.SetReadLimit(-1)

		var cfg map[string]any
		if err := wsjson.Read(ctx, ws, &cfg); err != nil {
			t.Fatalf("failed reading config: %v", err)
		}
		waitClientsCount(t, srv.clients, 1)

		failWrite.Store(true)

		deadline := time.Now().Add(2 * time.Second)
		for {
			srv.clients.broadcast([]byte(`{}`))
			srv.clients.mu.RLock()
			remaining := len(srv.clients.m)
			srv.clients.mu.RUnlock()
			if remaining == 0 {
				break
			}
			if time.Now().After(deadline) {
				t.Fatalf("clients count = %d, want 0 after write error", remaining)
			}
			time.Sleep(5 * time.Millisecond)
		}
	})
}

type writeFailListener struct {
	net.Listener
	failWrite *atomic.Bool
}

func (l *writeFailListener) Accept() (net.Conn, error) {
	c, err := l.Listener.Accept()
	if err != nil {
		return nil, err
	}
	return &writeFailConn{Conn: c, failWrite: l.failWrite}, nil
}

type writeFailConn struct {
	net.Conn
	failWrite *atomic.Bool
}

func (c *writeFailConn) Write(p []byte) (int, error) {
	if c.failWrite.Load() {
		return 0, errors.New("injected write error")
	}
	return c.Conn.Write(p)
}

func waitClientsCount(t *testing.T, c *clients, want int) {
	t.Helper()

	deadline := time.Now().Add(2 * time.Second)
	for {
		c.mu.RLock()
		got := len(c.m)
		c.mu.RUnlock()
		if got == want {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("clients count = %d, want %d", got, want)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func testRegister(t *testing.T, f http.Handler, baseURL string) {
	testIndex(t, f, baseURL)
	ws := strings.TrimRight(baseURL, "/") + "/ws"
	testWs(t, f, ws)
}

func TestRegister(t *testing.T) {
	t.Run("defaultmux", func(t *testing.T) {
		t.Parallel()

		mux := http.DefaultServeMux

		Register(mux)
		testRegister(t, mux, "http://example.com/debug/statsviz/")
	})

	t.Run("default", func(t *testing.T) {
		t.Parallel()

		mux := http.NewServeMux()

		newServer(t).Register(mux)
		testRegister(t, mux, "http://example.com/debug/statsviz/")
	})

	t.Run("zero-value", func(t *testing.T) {
		t.Parallel()

		mux := http.NewServeMux()

		var srv Server
		srv.Register(mux)
		testRegister(t, mux, "http://example.com/debug/statsviz/")
	})

	t.Run("root", func(t *testing.T) {
		t.Parallel()

		mux := http.NewServeMux()

		srv := newServer(t, Root(""))
		srv.Register(mux)
		testRegister(t, mux, "http://example.com/")
	})

	t.Run("slash", func(t *testing.T) {
		t.Parallel()

		mux := http.NewServeMux()

		srv := newServer(t, Root("/"))
		srv.Register(mux)
		testRegister(t, mux, "http://example.com/")
	})

	t.Run("root2", func(t *testing.T) {
		t.Parallel()

		mux := http.NewServeMux()

		srv := newServer(t, Root("/path/to/statsviz"))
		srv.Register(mux)
		testRegister(t, mux, "http://example.com/path/to/statsviz/")
	})

	t.Run("root+frequency", func(t *testing.T) {
		t.Parallel()

		mux := http.NewServeMux()

		srv := newServer(t,
			Root("/path/to/statsviz"),
			SendFrequency(100*time.Millisecond),
		)
		srv.Register(mux)
		testRegister(t, mux, "http://example.com/path/to/statsviz/")
	})

	t.Run("non-positive frequency", func(t *testing.T) {
		t.Parallel()

		_, err := NewServer(
			Root("/path/to/statsviz"),
			SendFrequency(-1),
		)
		if err == nil {
			t.Errorf("NewServer() should have errored")
		}
	})
}
