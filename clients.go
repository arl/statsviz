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

// client is a connected WebSocket client.
type client struct {
	conn *websocket.Conn
	ch   chan []byte // messages to send, from broadcast

	// ctx is done once the connection is over. It's not derived from the
	// server's context: coder/websocket drops the connection as soon as the
	// context passed to Reader is done, while on server close writeClient must
	// first send a close frame, and drainReads read the client's reply.
	ctx    context.Context
	cancel context.CancelFunc

	readerDone chan struct{} // closed once drainReads has returned
}

func (c *clients) add(conn *websocket.Conn) {
	dbglog("adding client")

	// Ws already refuses connections after Close, but Close may have been
	// called while the connection was being upgraded.
	if c.closed() {
		conn.CloseNow()
		return
	}

	ctx, cancel := context.WithCancel(context.Background())
	cl := &client{
		conn:       conn,
		ch:         make(chan []byte),
		ctx:        ctx,
		cancel:     cancel,
		readerDone: make(chan struct{}),
	}
	go func() {
		defer close(cl.readerDone)
		defer cl.cancel()
		drainReads(cl.ctx, conn)
	}()

	// Send config first.
	wctx, wcancel := context.WithTimeout(cl.ctx, writeTimeout)
	err := wsjson.Write(wctx, conn, wsmsg{Event: "config", Data: c.cfg})
	wcancel()
	if err != nil {
		dbglog("failed to send config: %v", err)
		cl.close()
		return
	}

	c.mu.Lock()
	c.m[conn] = cl.ch
	c.mu.Unlock()

	go c.writeClient(cl)
}

// drainReads reads from conn so that control frames (ping, pong, close) are
// handled and disconnections are noticed. Clients aren't expected to send data
// messages: receiving one closes the connection with StatusPolicyViolation.
func drainReads(ctx context.Context, conn *websocket.Conn) {
	// Avoid conn.CloseRead: on unexpected messages it calls Close, which waits up
	// to 15s for the CloseRead goroutine to exit (as of coder/websocket v1.8.17).
	_, _, err := conn.Reader(ctx)
	if err == nil {
		conn.Close(websocket.StatusPolicyViolation, "unexpected data message")
		return
	}
	conn.CloseNow()
}

// close closes the connection, if still open, and waits for drainReads to
// return.
func (cl *client) close() {
	cl.cancel()
	cl.conn.CloseNow()
	<-cl.readerDone
}

// writeClient sends the broadcast messages to cl until the connection is over
// or the server is closed, then removes cl.
func (c *clients) writeClient(cl *client) {
	defer func() {
		c.mu.Lock()
		delete(c.m, cl.conn)
		c.mu.Unlock()

		cl.close()
		dbglog("removed client")
	}()

	for {
		select {
		case <-c.ctx.Done():
			cl.conn.Close(websocket.StatusGoingAway, "server closed")
			return
		case <-cl.ctx.Done():
			return
		case msg := <-cl.ch:
			// If the write times out, the connection is closed.
			wctx, wcancel := context.WithTimeout(cl.ctx, writeTimeout)
			err := cl.conn.Write(wctx, websocket.MessageText, msg)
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
