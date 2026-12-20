package main

import (
	"fmt"
	"log"
	"net/http"

	"github.com/arl/statsviz"
	example "github.com/arl/statsviz/_example"
)

// Example showing how to make http.NewServeMux act like gorilla/mux NewRouter.

func main() {
	// Force the GC to work to make the plots "move".
	go example.Work()

	// Create statsviz server and register its handlers on a standard mux.
	srv, _ := statsviz.NewServer()
	mux := http.NewServeMux()

	// Keep the original Gorilla router's GET-only behavior. In particular, a
	// ServeMux "GET" pattern would also match HEAD requests.
	getOnly := func(h http.HandlerFunc) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			if r.Method != http.MethodGet {
				w.WriteHeader(http.StatusMethodNotAllowed)
				return
			}
			h(w, r)
		}
	}

	mux.HandleFunc("/debug/statsviz/ws", getOnly(srv.Ws()))
	mux.HandleFunc("/debug/statsviz/", getOnly(srv.Index()))

	// Gorilla's PathPrefix did not match the path without a trailing slash.
	// The exact pattern also prevents ServeMux from redirecting it to the
	// subtree pattern above.
	mux.HandleFunc("/debug/statsviz", http.NotFound)

	fmt.Println("Point your browser to http://localhost:8086/debug/statsviz/")
	log.Fatal(http.ListenAndServe(":8086", mux))
}
