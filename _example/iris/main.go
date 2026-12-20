package main

import (
	"fmt"
	"log"
	"net/http"

	"github.com/kataras/iris/v14"

	"github.com/arl/statsviz"
	example "github.com/arl/statsviz/_example"
)

func main() {
	// Force the GC to work to make the plots "move".
	go example.Work()

	// Run the iris application.
	app := iris.New()
	go func() { log.Fatal(app.Listen(":8089")) }()

	// Serve Statsviz on a dedicated stdlib server.
	mux := http.NewServeMux()
	statsviz.Register(mux)

	fmt.Println("Point your browser to http://localhost:8088/debug/statsviz/")
	log.Fatal(http.ListenAndServe(":8088", mux))
}
