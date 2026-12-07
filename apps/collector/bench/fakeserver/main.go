// Command fakeserver serves a deterministic PubAPI-shaped dataset on loopback for
// the Go versus TypeScript collector benchmark (BENCHMARK.md). Never a real API.
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"strings"
)

func main() {
	addr := flag.String("addr", "127.0.0.1:0", "listen address")
	months := flag.Int("months", 60, "monthly archives announced")
	kib := flag.Int("kib", 512, "approximate size of each monthly archive in KiB")
	flag.Parse()

	user := "bench_player"
	base := "/pub/player/" + user
	urls := []string{} // "archives": [] rather than null for an empty account
	bodies := map[string][]byte{}
	for i := range *months {
		y, m := 2021+i/12, i%12+1
		urls = append(urls, fmt.Sprintf("https://api.chess.com%s/games/%d/%02d", base, y, m))
		bodies[fmt.Sprintf("%s/games/%d/%02d", base, y, m)] = archive(y, m, *kib)
	}
	bodies[base], _ = json.Marshal(map[string]any{"username": user, "player_id": 1, "status": "basic"})
	bodies[base+"/stats"], _ = json.Marshal(map[string]any{"chess_rapid": map[string]any{"last": map[string]any{"rating": 1500}}})
	bodies[base+"/games/archives"], _ = json.Marshal(map[string]any{"archives": urls})

	ln, err := net.Listen("tcp", *addr)
	if err != nil {
		log.Fatal(err)
	}
	fmt.Fprintln(os.Stdout, ln.Addr().String()) // the harness reads the bound address
	log.Fatal(http.Serve(ln, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, ok := bodies[r.URL.Path]
		if !ok {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(body)
	})))
}

// archive builds a month of games whose JSON is about kib KiB.
func archive(y, m, kib int) []byte {
	moves := strings.Repeat("1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 ", 20)
	var games []map[string]any
	size := 0
	for i := 0; size < kib*1024; i++ {
		g := map[string]any{
			"url":          fmt.Sprintf("https://www.chess.com/game/live/%d%02d%05d", y, m, i),
			"pgn":          fmt.Sprintf("[Event \"Live Chess\"]\n[Date \"%d.%02d.01\"]\n[White \"bench_player\"]\n[Black \"opponent_%d\"]\n\n%s1-0\n", y, m, i, moves),
			"time_control": "600",
			"end_time":     1600000000 + i,
			"rated":        true,
			"tcn":          "mC0Kgv5Q",
			"time_class":   "rapid",
			"rules":        "chess",
			"white":        map[string]any{"username": "bench_player", "rating": 1500, "result": "win"},
			"black":        map[string]any{"username": fmt.Sprintf("opponent_%d", i), "rating": 1490, "result": "resigned"},
		}
		b, _ := json.Marshal(g)
		size += len(b) + 1
		games = append(games, g)
	}
	out, _ := json.Marshal(map[string]any{"games": games})
	return out
}
