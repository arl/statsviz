package main

import (
	"fmt"
	"log"
	"net/http"

	"github.com/arl/statsviz"
	example "github.com/arl/statsviz/_example"
)

func main() {
	// Force the GC to work to make the plots "move".
	go example.Work()

	mux := http.NewServeMux()

	// Create a Statsviz server and register its handlers manually.
	srv, _ := statsviz.NewServer()
	mux.Handle("GET /debug/statsviz/", srv.Index())
	mux.Handle("GET /debug/statsviz/ws", srv.Ws())

	fmt.Println("Point your browser to http://localhost:8086/debug/statsviz/")
	log.Fatal(http.ListenAndServe(":8086", mux))
}
