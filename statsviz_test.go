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
	"os"
	"os/exec"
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

func wsURL(tb testing.TB, serverURL, path string) string {
	tb.Helper()

	u, err := url.Parse(serverURL)
	if err != nil {
		tb.Fatal(err)
	}
	u.Scheme = "ws"
	if path != "" {
		p, err := url.Parse(path)
		if err != nil {
			tb.Fatal(err)
		}
		u.Path = p.Path
	}
	return u.String()
}

func dialWs(tb testing.TB, rawURL string, opts *websocket.DialOptions) *websocket.Conn {
	tb.Helper()

	ws, _, err := websocket.Dial(tb.Context(), rawURL, opts)
	if err != nil {
		tb.Fatal(err)
	}
	tb.Cleanup(func() { _ = ws.CloseNow() })
	ws.SetReadLimit(-1)
	return ws
}

func dialAndReadConfig(tb testing.TB, rawURL string) *websocket.Conn {
	tb.Helper()

	ws := dialWs(tb, rawURL, nil)
	var cfg map[string]any
	if err := wsjson.Read(tb.Context(), ws, &cfg); err != nil {
		tb.Fatalf("failed reading json from websocket: %v", err)
	}
	if cfg["event"] != "config" {
		tb.Errorf("first event = %v, want %q", cfg["event"], "config")
	}
	return ws
}

func startTestWsServer(tb testing.TB, opts ...Option) (*Server, string) {
	tb.Helper()

	srv := newServer(tb, opts...)
	tb.Cleanup(func() { _ = srv.Close() })

	s := httptest.NewServer(srv.Ws())
	tb.Cleanup(s.Close)

	return srv, wsURL(tb, s.URL, "")
}

func assertClosed(tb testing.TB, ws *websocket.Conn) {
	tb.Helper()

	_, _, err := ws.Read(tb.Context())
	if err == nil || errors.Is(err, context.Canceled) {
		tb.Fatalf("expected connection close error, got %v", err)
	}
}

func testWs(t *testing.T, f http.Handler, URL string) {
	t.Helper()

	s := httptest.NewServer(f)
	t.Cleanup(s.Close)

	ws := dialAndReadConfig(t, wsURL(t, s.URL, URL))
	ctx := t.Context()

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

	_, rawURL := startTestWsServer(t)

	_, resp, err := websocket.Dial(t.Context(), rawURL, &websocket.DialOptions{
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
	const childEnv = "STATSVIZ_WS_DEBUG_TEST_CHILD"
	if os.Getenv(childEnv) == "1" {
		_, rawURL := startTestWsServer(t)
		ws := dialWs(t, rawURL, &websocket.DialOptions{
			HTTPHeader: http.Header{"Origin": {"http://cross-origin.example.com"}},
		})
		if !debug.Load() {
			t.Fatal("debug logging was not enabled by STATSVIZ_DEBUG")
		}
		var cfg map[string]any
		if err := wsjson.Read(t.Context(), ws, &cfg); err != nil {
			t.Fatalf("failed reading config from websocket: %v", err)
		}
		if cfg["event"] != "config" {
			t.Fatalf("first event = %v, want %q", cfg["event"], "config")
		}
		if err := ws.Close(websocket.StatusNormalClosure, ""); err != nil {
			t.Fatalf("failed closing websocket: %v", err)
		}
		return
	}

	// wsAcceptOptions is initialized once, so test debug mode in a fresh process.
	t.Setenv("STATSVIZ_DEBUG", "1")
	t.Setenv(childEnv, "1")
	cmd := exec.Command(os.Args[0], "-test.run=^TestWsDebug$")
	if output, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("debug-mode subprocess failed: %v\n%s", err, output)
	}
}

func TestWsControlAndLifecycle(t *testing.T) {
	t.Parallel()

	t.Run("ping-and-client-close", testWsPingAndClientClose)
	t.Run("unexpected-client-message", testWsUnexpectedClientMessage)
	t.Run("server-close", testWsServerClose)
	t.Run("add-after-server-close", testWsAddAfterServerClose)
	t.Run("config-write-error", testWsConfigWriteError)
	t.Run("write-error", testWsWriteError)
}

func testWsPingAndClientClose(t *testing.T) {
	t.Parallel()

	srv, rawURL := startTestWsServer(t, SendFrequency(20*time.Millisecond))
	ws := dialAndReadConfig(t, rawURL)
	ctx := t.Context()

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
	if err := <-readDone; websocket.CloseStatus(err) != websocket.StatusNormalClosure && !errors.Is(err, net.ErrClosed) {
		t.Fatalf("reader err = %v, want close status %v or net.ErrClosed", err, websocket.StatusNormalClosure)
	}

	waitClientsCount(t, srv.clients, 0, nil)
}

func testWsUnexpectedClientMessage(t *testing.T) {
	t.Parallel()

	srv, rawURL := startTestWsServer(t, SendFrequency(time.Hour))
	ws := dialAndReadConfig(t, rawURL)
	ctx := t.Context()

	if err := ws.Write(ctx, websocket.MessageText, []byte("unexpected")); err != nil {
		t.Fatalf("write failed: %v", err)
	}

	_, _, err := ws.Read(ctx)
	if got := websocket.CloseStatus(err); got != websocket.StatusPolicyViolation {
		t.Fatalf("close status = %v (err=%v), want %v", got, err, websocket.StatusPolicyViolation)
	}

	waitClientsCount(t, srv.clients, 0, nil)
}

func testWsServerClose(t *testing.T) {
	t.Parallel()

	srv, rawURL := startTestWsServer(t, SendFrequency(time.Hour))
	ws := dialAndReadConfig(t, rawURL)

	srv.Close()
	assertClosed(t, ws)
	waitClientsCount(t, srv.clients, 0, nil)
}

func testWsAddAfterServerClose(t *testing.T) {
	t.Parallel()

	srv, rawURL := startTestWsServer(t, SendFrequency(time.Hour))
	srv.Close()

	ws := dialWs(t, rawURL, nil)
	assertClosed(t, ws)
	waitClientsCount(t, srv.clients, 0, nil)
}

func startWriteFailServer(t *testing.T, failFrame bool) (*Server, string, *atomic.Bool) {
	t.Helper()

	srv := newServer(t, SendFrequency(time.Hour))
	t.Cleanup(func() { _ = srv.Close() })

	baseListener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	var failWrite atomic.Bool
	s := httptest.NewUnstartedServer(srv.Ws())
	s.Listener = &writeFailListener{Listener: baseListener, failWrite: &failWrite, failFrame: failFrame}
	s.Start()
	t.Cleanup(s.Close)

	return srv, wsURL(t, s.URL, ""), &failWrite
}

func testWsConfigWriteError(t *testing.T) {
	t.Parallel()

	srv, rawURL, _ := startWriteFailServer(t, true)
	ws := dialWs(t, rawURL, nil)
	assertClosed(t, ws)
	waitClientsCount(t, srv.clients, 0, nil)
}

func testWsWriteError(t *testing.T) {
	t.Parallel()

	srv, rawURL, failWrite := startWriteFailServer(t, false)
	dialAndReadConfig(t, rawURL)
	waitClientsCount(t, srv.clients, 1, nil)

	failWrite.Store(true)
	waitClientsCount(t, srv.clients, 0, func() {
		srv.clients.broadcast([]byte(`{}`))
	})
}

type writeFailListener struct {
	net.Listener
	failWrite *atomic.Bool
	failFrame bool
}

func (l *writeFailListener) Accept() (net.Conn, error) {
	c, err := l.Listener.Accept()
	if err != nil {
		return nil, err
	}
	return &writeFailConn{Conn: c, failWrite: l.failWrite, failFrame: l.failFrame}, nil
}

type writeFailConn struct {
	net.Conn
	failWrite *atomic.Bool
	failFrame bool
}

func (c *writeFailConn) Write(p []byte) (int, error) {
	if c.failWrite.Load() || (c.failFrame && len(p) > 0 && p[0] == 0x81) {
		return 0, errors.New("injected write error")
	}
	return c.Conn.Write(p)
}

func waitClientsCount(t *testing.T, c *clients, want int, onTick func()) {
	t.Helper()

	deadline := time.Now().Add(2 * time.Second)
	for {
		if onTick != nil {
			onTick()
		}
		c.mu.RLock()
		got := len(c.m)
		c.mu.RUnlock()
		if got == want {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("clients count = %d, want %d", got, want)
		}
		time.Sleep(5 * time.Millisecond)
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
