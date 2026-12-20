package statsviz

import (
	"context"
	"sync"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"

	"github.com/arl/statsviz/internal/plot"
)

// writeTimeout bounds the time a single message can take to be written to a
// client. A client that stops reading while keeping its connection open is
// dropped after that, rather than holding its goroutine and connection until
// the server is closed.
const writeTimeout = 10 * time.Second

type clients struct {
	cfg *plot.Config
	ctx context.Context

	mu sync.RWMutex
	m  map[*websocket.Conn]chan []byte
}

func newClients(ctx context.Context, cfg *plot.Config) *clients {
	return &clients{
		m:   make(map[*websocket.Conn]chan []byte),
		cfg: cfg,
		ctx: ctx,
	}
}

// closed reports whether the server has been closed.
func (c *clients) closed() bool {
	return c.ctx.Err() != nil
}

type wsmsg struct {
	Event string `json:"event"`
	Data  any    `json:"data"`
}

func (c *clients) add(conn *websocket.Conn) {
	dbglog("adding client")

	// Ws already refuses connections after Close, but Close may have been
	// called while the connection was being upgraded.
	if c.closed() {
		conn.CloseNow()
		return
	}

	// Not derived from c.ctx: coder/websocket drops the connection as soon as
	// the context passed to Reader is done, while on server close writeClient
	// must first send a close frame, and drainReads read the client's reply.
	connCtx, cancel := context.WithCancel(context.Background())
	readerDone := make(chan struct{})
	go func() {
		defer close(readerDone)
		defer cancel()
		drainReads(connCtx, conn)
	}()

	// Send config first.
	wctx, wcancel := context.WithTimeout(connCtx, writeTimeout)
	err := wsjson.Write(wctx, conn, wsmsg{Event: "config", Data: c.cfg})
	wcancel()
	if err != nil {
		dbglog("failed to send config: %v", err)
		cleanupClient(conn, cancel, readerDone)
		return
	}

	ch := make(chan []byte)

	c.mu.Lock()
	c.m[conn] = ch
	c.mu.Unlock()

	go c.writeClient(connCtx, conn, ch, cancel, readerDone)
}

// drainReads reads from conn so that control frames (ping, pong, close) are
// handled and disconnections are noticed. Clients aren't expected to send data
// messages: receiving one closes the connection with StatusPolicyViolation.
func drainReads(ctx context.Context, conn *websocket.Conn) {
	// Avoid conn.CloseRead: on unexpected messages it calls Close, which waits up
	// to 15s for the CloseRead goroutine to exit (coder/websocket v1.8.16).
	_, _, err := conn.Reader(ctx)
	if err == nil {
		conn.Close(websocket.StatusPolicyViolation, "unexpected data message")
		return
	}
	conn.CloseNow()
}

func cleanupClient(conn *websocket.Conn, cancel context.CancelFunc, readerDone <-chan struct{}) {
	cancel()
	conn.CloseNow()
	<-readerDone
}

func (c *clients) writeClient(
	connCtx context.Context,
	conn *websocket.Conn,
	ch <-chan []byte,
	cancel context.CancelFunc,
	readerDone <-chan struct{},
) {
	defer func() {
		c.mu.Lock()
		delete(c.m, conn)
		c.mu.Unlock()

		cleanupClient(conn, cancel, readerDone)
		dbglog("removed client")
	}()

	for {
		select {
		case <-c.ctx.Done():
			conn.Close(websocket.StatusGoingAway, "server closed")
			return
		case <-connCtx.Done():
			return
		case msg := <-ch:
			// If the write times out, the connection is closed.
			wctx, wcancel := context.WithTimeout(connCtx, writeTimeout)
			err := conn.Write(wctx, websocket.MessageText, msg)
			wcancel()
			if err != nil {
				dbglog("failed to send data: %v", err)
				return
			}
		}
	}
}

func (c *clients) broadcast(buf []byte) {
	c.mu.RLock()
	defer c.mu.RUnlock()

	for _, ch := range c.m {
		select {
		case ch <- buf:
		default:
			// if a client is not keeping up, we
			// drop the message for that client.
			dbglog("dropping message to client")
		}
	}
}
