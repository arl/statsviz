package statsviz

import (
	"context"
	"sync"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"

	"github.com/arl/statsviz/internal/plot"
)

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

type wsmsg struct {
	Event string `json:"event"`
	Data  any    `json:"data"`
}

func (c *clients) add(conn *websocket.Conn) {
	dbglog("adding client")

	// Statsviz only writes to clients, so read from the connection to handle
	// control frames (ping/pong/close) and detect disconnection or unexpected
	// client messages. We manage this goroutine directly rather than using
	// conn.CloseRead so closing on an unexpected message does not self-deadlock
	// waiting on CloseRead's exit barrier.
	connCtx, cancel := context.WithCancel(c.ctx)
	readerDone := make(chan struct{})
	go func() {
		defer close(readerDone)
		defer cancel()

		_, _, err := conn.Reader(connCtx)
		if err == nil {
			conn.Close(websocket.StatusPolicyViolation, "unexpected data message")
			return
		}
		conn.CloseNow()
	}()

	cleanup := func() {
		cancel()
		conn.CloseNow()
		<-readerDone
	}

	// Send config first.
	err := wsjson.Write(connCtx, conn, wsmsg{Event: "config", Data: c.cfg})
	if err != nil {
		dbglog("failed to send config: %v", err)
		cleanup()
		return
	}

	ch := make(chan []byte)

	c.mu.Lock()
	if connCtx.Err() != nil {
		c.mu.Unlock()
		cleanup()
		return
	}
	c.m[conn] = ch
	c.mu.Unlock()

	go func() {
		defer func() {
			c.mu.Lock()
			delete(c.m, conn)
			c.mu.Unlock()

			cleanup()
			dbglog("removed client")
		}()

		for {
			select {
			case <-connCtx.Done():
				return
			case msg := <-ch:
				if err := conn.Write(connCtx, websocket.MessageText, msg); err != nil {
					dbglog("failed to send data: %v", err)
					return
				}
			}
		}
	}()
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
