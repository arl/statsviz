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
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"

	"github.com/arl/statsviz/internal/nettest"
	"github.com/arl/statsviz/internal/static"
)

func testIndex(tb testing.TB, f http.Handler, rawURL string) {
	tb.Helper()

	req := httptest.NewRequest("GET", rawURL, nil)
	w := httptest.NewRecorder()
	f.ServeHTTP(w, req)

	resp := w.Result()
	httpindex, _ := io.ReadAll(resp.Body)

	if resp.StatusCode != http.StatusOK {
		tb.Errorf("http status %v, want %v", resp.StatusCode, http.StatusOK)
	}

	if resp.Header.Get("Content-Type") != "text/html; charset=utf-8" {
		tb.Errorf("header[Content-Type] %s, want %s", resp.Header.Get("Content-Type"), "text/html; charset=utf-8")
	}

	fhtml, err := static.Assets().Open("index.html")
	if err != nil {
		tb.Fatalf("couldn't read index.html from assets Fs: %v", err)
	}
	fsindex, _ := io.ReadAll(fhtml)

	if !bytes.Equal(fsindex, httpindex) {
		tb.Errorf("read body is not that of index.html from assets")
	}
}

func newServer(tb testing.TB, opts ...Option) *Server {
	tb.Helper()

	srv, err := NewServer(opts...)
	if err != nil {
		tb.Fatal(err)
	}
	tb.Cleanup(func() { _ = srv.Close() })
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
	// The config message is larger than coder/websocket's 32KiB default limit.
	ws.SetReadLimit(-1)
	return ws
}

func dialAndReadConfig(tb testing.TB, rawURL string) *websocket.Conn {
	tb.Helper()
	return dialAndReadConfigWithOptions(tb, rawURL, nil)
}

func dialAndReadConfigWithOptions(tb testing.TB, rawURL string, opts *websocket.DialOptions) *websocket.Conn {
	tb.Helper()

	ws := dialWs(tb, rawURL, opts)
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
	s := httptest.NewServer(srv.Ws())
	tb.Cleanup(s.Close)

	return srv, wsURL(tb, s.URL, "")
}

func startSynctestWsServer(tb testing.TB, opts ...Option) (*Server, string, *http.Client) {
	tb.Helper()
	li := nettest.NewListener()
	return startSynctestWsServerWithListener(tb, li, li, opts...)
}

func startSynctestWsServerWithListener(
	tb testing.TB,
	li *nettest.Listener,
	listener net.Listener,
	opts ...Option,
) (*Server, string, *http.Client) {
	tb.Helper()

	srv := newServer(tb, opts...)

	s := &httptest.Server{
		Listener: listener,
		Config:   &http.Server{Handler: srv.Ws()},
	}
	s.Start()

	httpClient := &http.Client{
		Transport: &http.Transport{
			DialContext: func(context.Context, string, string) (net.Conn, error) {
				return li.NewConn(), nil
			},
		},
	}
	tb.Cleanup(func() {
		// Close everything before the bubble ends, so that no goroutine is left
		// blocked: newServer's own cleanup would run too late.
		_ = srv.Close()
		s.Close()
		httpClient.CloseIdleConnections()
		synctest.Wait()
	})

	return srv, wsURL(tb, s.URL, ""), httpClient
}

func assertClosed(tb testing.TB, ws *websocket.Conn) {
	tb.Helper()

	_, _, err := ws.Read(tb.Context())
	if err == nil || errors.Is(err, context.Canceled) {
		tb.Fatalf("expected connection close error, got %v", err)
	}
}

func testWs(tb testing.TB, f http.Handler, rawURL string) {
	tb.Helper()

	s := httptest.NewServer(f)
	tb.Cleanup(s.Close)

	ws := dialAndReadConfig(tb, wsURL(tb, s.URL, rawURL))
	ctx := tb.Context()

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
			tb.Fatalf("failed reading json from websocket: %v", err)
		}

		// The time series must have one and only one element
		if len(msg.Data.Series.CGo) != 1 {
			tb.Errorf("len(cgo) = %d, want 1", len(msg.Data.Series.CGo))
		}
		// Heatmaps should have many elements, check that there's more than one.
		if len(msg.Data.Series.SizeClasses) <= 1 {
			tb.Errorf("len(sizeClasses) = %d, want > 1", len(msg.Data.Series.SizeClasses))
		}
	}

	if err := ws.Close(websocket.StatusNormalClosure, ""); err != nil {
		tb.Fatalf("failed closing websocket: %v", err)
	}
}

func TestWsCantUpgrade(t *testing.T) {
	t.Parallel()

	req := httptest.NewRequest("GET", "http://example.com/debug/statsviz/ws", nil)
	w := httptest.NewRecorder()
	newServer(t).Ws()(w, req)

	if got := w.Result().StatusCode; got != http.StatusUpgradeRequired {
		t.Errorf("plain HTTP request: status = %v, want %v", got, http.StatusUpgradeRequired)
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
		if !debug() {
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

func TestWsConcurrent(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		_, rawURL, httpClient := startSynctestWsServer(t)
		ctx := t.Context()

		const numConns = 10
		const numMessages = 200

		var wg sync.WaitGroup
		for range numConns {
			wg.Go(func() {
				ws, _, err := websocket.Dial(ctx, rawURL, &websocket.DialOptions{HTTPClient: httpClient})
				if err != nil {
					t.Errorf("dial failed: %v", err)
					return
				}
				defer ws.CloseNow()
				// The config message is larger than coder/websocket's 32KiB default limit.
				ws.SetReadLimit(-1)

				// Read the config, then data messages, while the other
				// connections do the same.
				for range 1 + numMessages {
					var msg map[string]any
					if err := wsjson.Read(ctx, ws, &msg); err != nil {
						t.Errorf("read failed: %v", err)
						return
					}
				}

				if err := ws.Close(websocket.StatusNormalClosure, ""); err != nil {
					t.Errorf("close failed: %v", err)
				}
			})
		}
		wg.Wait()
	})
}

func TestWsPingAndClientClose(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		srv, rawURL, httpClient := startSynctestWsServer(t, SendFrequency(20*time.Millisecond))
		ws := dialAndReadConfigWithOptions(t, rawURL, &websocket.DialOptions{HTTPClient: httpClient})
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

		checkClientsCount(t, srv.clients, 0)
	})
}

func TestWsUnexpectedClientMessage(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		srv, rawURL, httpClient := startSynctestWsServer(t, SendFrequency(time.Hour))
		ws := dialAndReadConfigWithOptions(t, rawURL, &websocket.DialOptions{HTTPClient: httpClient})
		ctx := t.Context()

		if err := ws.Write(ctx, websocket.MessageText, []byte("unexpected")); err != nil {
			t.Fatalf("write failed: %v", err)
		}

		_, _, err := ws.Read(ctx)
		if got := websocket.CloseStatus(err); got != websocket.StatusPolicyViolation {
			t.Fatalf("close status = %v (err=%v), want %v", got, err, websocket.StatusPolicyViolation)
		}

		checkClientsCount(t, srv.clients, 0)
	})
}

func TestWsServerClose(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		srv, rawURL, httpClient := startSynctestWsServer(t, SendFrequency(time.Hour))
		ws := dialAndReadConfigWithOptions(t, rawURL, &websocket.DialOptions{HTTPClient: httpClient})

		start := time.Now()
		srv.Close()

		_, _, err := ws.Read(t.Context())
		if got := websocket.CloseStatus(err); got != websocket.StatusGoingAway {
			t.Fatalf("close status = %v (err=%v), want %v", got, err, websocket.StatusGoingAway)
		}
		checkClientsCount(t, srv.clients, 0)

		// The bubble's clock only moves if something waits on a timer, such as
		// a close handshake timing out.
		if d := time.Since(start); d != 0 {
			t.Errorf("closing the connection took %v, want no wait", d)
		}
	})
}

func TestWsAddAfterServerClose(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		srv, rawURL, httpClient := startSynctestWsServer(t, SendFrequency(time.Hour))
		srv.Close()

		_, resp, err := websocket.Dial(t.Context(), rawURL, &websocket.DialOptions{HTTPClient: httpClient})
		if err == nil {
			t.Fatal("expected dial to fail after server close")
		}
		if resp == nil || resp.StatusCode != http.StatusServiceUnavailable {
			t.Fatalf("dial response = %v, want %v", resp, http.StatusServiceUnavailable)
		}
		checkClientsCount(t, srv.clients, 0)
	})
}

func startWriteFailServer(tb testing.TB, failFrame bool) (*Server, string, *http.Client, *atomic.Bool) {
	tb.Helper()
	li := nettest.NewListener()
	var failWrite atomic.Bool
	listener := &writeFailListener{Listener: li, failWrite: &failWrite, failFrame: failFrame}
	srv, rawURL, httpClient := startSynctestWsServerWithListener(
		tb, li, listener, SendFrequency(time.Hour),
	)
	return srv, rawURL, httpClient, &failWrite
}

func TestWsConfigWriteError(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		srv, rawURL, httpClient, _ := startWriteFailServer(t, true)
		ws := dialWs(t, rawURL, &websocket.DialOptions{HTTPClient: httpClient})
		assertClosed(t, ws)
		checkClientsCount(t, srv.clients, 0)
	})
}

func TestWsWriteError(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		srv, rawURL, httpClient, failWrite := startWriteFailServer(t, false)
		dialAndReadConfigWithOptions(t, rawURL, &websocket.DialOptions{HTTPClient: httpClient})
		checkClientsCount(t, srv.clients, 1)

		failWrite.Store(true)
		srv.clients.broadcast([]byte(`{}`))
		checkClientsCount(t, srv.clients, 0)
	})
}

func TestWsWriteTimeout(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		li := nettest.NewListener()
		srv, rawURL, _ := startSynctestWsServerWithListener(t, li, li, SendFrequency(time.Hour))

		// Dial with our own client to get hold of the client side of the conn.
		var cli *nettest.Conn
		httpClient := &http.Client{
			Transport: &http.Transport{
				DialContext: func(context.Context, string, string) (net.Conn, error) {
					cli = li.NewConn()
					return cli, nil
				},
			},
		}
		dialAndReadConfigWithOptions(t, rawURL, &websocket.DialOptions{HTTPClient: httpClient})
		checkClientsCount(t, srv.clients, 1)

		// The client stops reading: once its 1-byte read buffer is full,
		// server writes block.
		cli.SetReadBufferSize(1)
		srv.clients.broadcast([]byte(`{"event":"data"}`))
		synctest.Wait()
		checkClientsCount(t, srv.clients, 1)

		time.Sleep(writeTimeout)
		checkClientsCount(t, srv.clients, 0)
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
	// 0x81 is the FIN bit plus the text opcode, marking a complete text frame.
	const finalTextFrameHeader = 0x81
	if c.failWrite.Load() || (c.failFrame && len(p) > 0 && p[0] == finalTextFrameHeader) {
		return 0, errors.New("injected write error")
	}
	return c.Conn.Write(p)
}

func checkClientsCount(tb testing.TB, c *clients, want int) {
	tb.Helper()

	synctest.Wait()
	c.mu.RLock()
	got := len(c.m)
	c.mu.RUnlock()
	if got != want {
		tb.Fatalf("clients count = %d, want %d", got, want)
	}
}

func TestClientsBroadcastDropsMessageForSlowClient(t *testing.T) {
	t.Parallel()

	c := newClients(t.Context(), nil)
	c.m[new(websocket.Conn)] = make(chan []byte) // nobody receives

	// Must not block: the message is dropped for that client.
	c.broadcast([]byte("message"))
}

func TestZeroValueServer(t *testing.T) {
	t.Parallel()

	t.Run("index", func(t *testing.T) {
		t.Parallel()

		var srv Server
		defer srv.Close()
		testIndex(t, srv.Index(), "http://example.com/debug/statsviz/")
	})

	t.Run("ws", func(t *testing.T) {
		t.Parallel()

		var srv Server
		defer srv.Close()
		testWs(t, srv.Ws(), "http://example.com/debug/statsviz/ws")
	})

	t.Run("close", func(t *testing.T) {
		t.Parallel()

		var srv Server
		if err := srv.Close(); err != nil {
			t.Fatalf("Close() = %v, want nil", err)
		}
	})
}

func testRegister(tb testing.TB, f http.Handler, baseURL string) {
	tb.Helper()

	testIndex(tb, f, baseURL)
	testWs(tb, f, strings.TrimRight(baseURL, "/")+"/ws")
}

var registerDefaultMux sync.Once

func TestRegister(t *testing.T) {
	t.Run("option error", func(t *testing.T) {
		wantErr := errors.New("option failed")
		err := Register(http.NewServeMux(), func(*Server) error { return wantErr })
		if !errors.Is(err, wantErr) {
			t.Fatalf("Register() error = %v, want %v", err, wantErr)
		}
	})

	t.Run("defaultmux", func(t *testing.T) {
		t.Parallel()

		// Registering twice on the same mux panics, which -count > 1 would do.
		registerDefaultMux.Do(func() { Register(http.DefaultServeMux) })
		testRegister(t, http.DefaultServeMux, "http://example.com/debug/statsviz/")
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
		defer srv.Close()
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

// The user interface needs the send interval to turn a time range into samples.
func TestWsConfigSendInterval(t *testing.T) {
	t.Parallel()
	_, url := startTestWsServer(t, SendFrequency(100*time.Millisecond))
	ws := dialWs(t, url, nil)

	var msg struct {
		Data struct {
			SendInterval int64 `json:"sendInterval"`
		} `json:"data"`
	}
	if err := wsjson.Read(t.Context(), ws, &msg); err != nil {
		t.Fatalf("failed reading config from websocket: %v", err)
	}
	if got := msg.Data.SendInterval; got != 100 {
		t.Errorf("config sendInterval = %d ms, want 100", got)
	}
}
