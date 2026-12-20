//go:build go1.25
// +build go1.25

package statsviz

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
	"testing/synctest"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"

	"github.com/arl/statsviz/internal/nettest"
)

func TestWsConcurrent(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		srv := newServer(t)
		srv.Register(http.NewServeMux())

		li := nettest.NewListener()
		s := &httptest.Server{
			Listener: li,
			Config:   &http.Server{Handler: srv.Ws()},
		}
		s.Start()

		// Build a "ws://" url using the httptest server URL.
		u, err := url.Parse(s.URL)
		if err != nil {
			t.Fatal(err)
		}
		u.Scheme = "ws"

		const numConns = 10
		const numMessages = 200

		errCh := make(chan error, numConns)

		httpClient := &http.Client{
			Transport: &http.Transport{
				DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
					c := li.NewConn()
					return c, nil
				},
			},
		}
		defer httpClient.CloseIdleConnections()

		ctx := t.Context()

		for i := range numConns {
			go func(connID int) {
				ws, _, err := websocket.Dial(ctx, u.String(), &websocket.DialOptions{
					HTTPClient: httpClient,
				})
				if err != nil {
					errCh <- err
					return
				}
				defer ws.CloseNow()
				ws.SetReadLimit(-1)

				// First message is the plots configuration
				var cfg map[string]any
				if err := wsjson.Read(ctx, ws, &cfg); err != nil {
					errCh <- err
					return
				}

				// Read multiple data messages to ensure state is being accessed
				for range numMessages {
					var msg map[string]any
					if err := wsjson.Read(ctx, ws, &msg); err != nil {
						errCh <- err
						return
					}
				}

				if err := ws.Close(websocket.StatusNormalClosure, ""); err != nil {
					errCh <- err
					return
				}

				errCh <- nil
			}(i)
		}

		for i := range numConns {
			if err := <-errCh; err != nil {
				t.Fatalf("connection %d failed: %v", i, err)
			}
		}

		srv.Close()
		s.Close()

		synctest.Wait()
	})
}
