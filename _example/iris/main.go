package main

import (
	"fmt"
	"log"
	"net/http"

	"github.com/kataras/iris/v12"

	"github.com/arl/statsviz"
	example "github.com/arl/statsviz/_example"
)

func main() {
	// Force the GC to work to make the plots "move".
	go example.Work()

	app := iris.New()

	// Need to run iris in a separate goroutine so we can start the dedicated
	// http server for Statsviz.
	go func() {
		if err := app.Listen(":8089"); err != nil {
			log.Fatal(err)
		}
	}()

	mux := http.NewServeMux()

	// Register Statsviz handlers on the mux.
	_ = statsviz.Register(mux)

	fmt.Println("Point your browser to http://localhost:8088/debug/statsviz")

	// NewHost puts the http server for statsviz under the control of iris but
	// iris won't touch its handlers.
	log.Fatal(app.NewHost(&http.Server{Addr: ":8088", Handler: mux}).ListenAndServe())
}
