// Command collector fetches Chess.com PubAPI, Riot API and Data Dragon documents
// into the ingest_* tables (docs/bigzoo-os/contract.md §6).
//
//	collector run --once [--provider chesscom|riot|ddragon]
//	collector serve
//	collector healthcheck
//	collector version
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"finance-os/collector/internal/chesscom"
	"finance-os/collector/internal/config"
	"finance-os/collector/internal/ddragon"
	"finance-os/collector/internal/fetch"
	"finance-os/collector/internal/ingest"
	"finance-os/collector/internal/pgstore"
	"finance-os/collector/internal/riot"
	"finance-os/collector/internal/runner"
)

// version is set at build time (-ldflags "-X main.version=...").
var version = "dev"

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, os.Interrupt)
	code := run(ctx, os.Args[1:], os.LookupEnv, os.Stdout, os.Stderr, nil)
	stop()
	os.Exit(code)
}

// run returns the process exit code: 0 success, 1 runtime failure, 2 usage error.
// onListen, when set, receives the bound probe address (tests).
func run(ctx context.Context, args []string, lookup config.LookupEnv, stdout, stderr io.Writer, onListen func(string)) int {
	if len(args) == 0 {
		fmt.Fprintln(stderr, "usage: collector run --once [--provider name] | serve | healthcheck | version")
		return 2
	}
	switch args[0] {
	case "version":
		fmt.Fprintln(stdout, version)
		return 0
	case "healthcheck":
		return healthcheck(ctx, lookup, stderr)
	case "run", "serve":
	default:
		fmt.Fprintf(stderr, "unknown command %q\n", args[0])
		return 2
	}

	fs := flag.NewFlagSet(args[0], flag.ContinueOnError)
	fs.SetOutput(stderr)
	once := fs.Bool("once", false, "run each provider once and exit")
	only := fs.String("provider", "", "limit to one provider: chesscom, riot or ddragon")
	if err := fs.Parse(args[1:]); err != nil {
		return 2
	}
	if args[0] == "run" && !*once {
		fmt.Fprintln(stderr, "collector run requires --once (use serve for the scheduler)")
		return 2
	}

	cfg, err := config.Load(lookup)
	if err != nil {
		fmt.Fprintf(stderr, "collector: invalid configuration: %v\n", err)
		return 1
	}
	logger := newLogger(stdout, cfg.LogLevel)
	var store ingest.Store
	if cfg.Enabled && cfg.DatabaseURL != "" {
		pg, err := pgstore.Open(ctx, cfg.DatabaseURL.Reveal())
		if err != nil {
			logger.Error("collector cannot open the database", "error", err.Error())
			return 1
		}
		defer pg.Close()
		store = pg
	}
	r := &runner.Runner{
		Entries:       entries(cfg, store, logger),
		Store:         store,
		Logger:        logger,
		Now:           time.Now,
		StartupJitter: time.Minute,
	}
	logger.Info("collector starting", "version", version, "mode", args[0], "enabled", cfg.Enabled, "riotKeyType", string(cfg.Riot.KeyType))

	if args[0] == "run" {
		if _, err := r.RunOnce(ctx, *only); err != nil {
			logger.Error("collector run failed", "error", err.Error())
			return 1
		}
		return 0
	}
	if err := serve(ctx, cfg.HTTPAddr, r, logger, onListen); err != nil {
		logger.Error("collector stopped with an error", "error", err.Error())
		return 1
	}
	return 0
}

// serve runs the scheduler and the internal probe server until ctx is done, then
// shuts the server down with a deadline.
func serve(ctx context.Context, addr string, r *runner.Runner, logger *slog.Logger, onListen func(string)) error {
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		return fmt.Errorf("listen: %w", err)
	}
	srv := &http.Server{Handler: r.Handler(), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 10 * time.Second}
	serveErr := make(chan error, 1)
	go func() { serveErr <- srv.Serve(ln) }()
	logger.Info("collector probes listening", "addr", ln.Addr().String())
	if onListen != nil {
		onListen(ln.Addr().String())
	}
	scheduler := make(chan struct{})
	go func() { r.Serve(ctx); close(scheduler) }()

	select {
	case <-ctx.Done():
	case err := <-serveErr:
		return fmt.Errorf("probe server: %w", err)
	}
	logger.Info("collector shutting down")
	// Probe requests are tiny: give them two seconds, then close what remains (a
	// pre-dialed keep-alive connection would otherwise hold Shutdown for 5 s).
	probeCtx, cancelProbe := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
	defer cancelProbe()
	err = srv.Shutdown(probeCtx)
	if errors.Is(err, context.DeadlineExceeded) {
		err = srv.Close()
	}
	shutdownCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
	defer cancel()
	select {
	case <-scheduler:
	case <-shutdownCtx.Done():
		return errors.New("scheduler did not stop within the shutdown deadline")
	}
	if err != nil {
		return fmt.Errorf("shutdown: %w", err)
	}
	logger.Info("collector stopped")
	return nil
}

// healthcheck is the container healthcheck (distroless: no shell, no curl).
func healthcheck(ctx context.Context, lookup config.LookupEnv, stderr io.Writer) int {
	addr := ":8090"
	if v, ok := lookup("COLLECTOR_HTTP_ADDR"); ok && strings.TrimSpace(v) != "" {
		addr = strings.TrimSpace(v)
	}
	_, port, err := net.SplitHostPort(addr)
	if err != nil {
		fmt.Fprintln(stderr, "healthcheck: invalid COLLECTOR_HTTP_ADDR")
		return 1
	}
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, "http://127.0.0.1:"+port+"/healthz", nil)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		fmt.Fprintln(stderr, "healthcheck: probe unreachable")
		return 1
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		fmt.Fprintf(stderr, "healthcheck: status %d\n", resp.StatusCode)
		return 1
	}
	return 0
}

func newLogger(w io.Writer, level string) *slog.Logger {
	var l slog.Level
	if err := l.UnmarshalText([]byte(level)); err != nil {
		l = slog.LevelInfo
	}
	return slog.New(slog.NewJSONHandler(w, &slog.HandlerOptions{Level: l})).With("service", "collector")
}

// entries builds the provider slots; only ready providers get a collector.
func entries(cfg config.Config, store ingest.Store, logger *slog.Logger) []runner.Entry {
	userAgent := "BigZoo-OS-collector/" + version
	var out []runner.Entry

	state, reason := cfg.ChesscomState()
	e := runner.Entry{Name: ingest.ProviderChesscom, State: state, Reason: reason, Interval: cfg.Chesscom.Interval}
	if state == config.StateReady {
		e.Provider = &chesscom.Collector{
			BaseURL: chesscom.BaseURL,
			Client:  client(cfg, http.Header{"User-Agent": {chesscom.UserAgent(version, cfg.Chesscom.Contact)}}, nil, logger),
			Store:   store, Logger: logger, Now: time.Now,
			MaxRequests: cfg.Chesscom.MaxRequests, MinGap: cfg.Chesscom.MinGap,
		}
	}
	out = append(out, e)

	state, reason = cfg.RiotState()
	e = runner.Entry{Name: ingest.ProviderRiot, State: state, Reason: reason, Interval: cfg.Riot.Interval}
	if state == config.StateReady {
		limits := riot.PersonalKeyLimits // development keys share the personal-key limits
		if cfg.Riot.KeyType == config.KeyProduction {
			limits = []riot.Limit{{Requests: 500, Period: 10 * time.Second}, {Requests: 30000, Period: 10 * time.Minute}}
		}
		e.Provider = &riot.Collector{
			Host:   riot.ProductionHost,
			Client: client(cfg, http.Header{"User-Agent": {userAgent}, "X-Riot-Token": {cfg.Riot.APIKey.Reveal()}}, riot.NewRateLimiter(limits), logger),
			Store:  store, Logger: logger, Now: time.Now, Config: cfg.Riot,
		}
		if cfg.Riot.KeyType != config.KeyProduction {
			logger.Info("riot key is not a production key: collected data is owner-only and must not power a public feature", "keyType", string(cfg.Riot.KeyType))
		}
	}
	out = append(out, e)

	state, reason = cfg.DDragonState()
	e = runner.Entry{Name: ingest.ProviderDDragon, State: state, Reason: reason, Interval: cfg.DDragon.Interval}
	if state == config.StateReady {
		e.Provider = &ddragon.Collector{
			BaseURL: ddragon.BaseURL,
			Client:  client(cfg, http.Header{"User-Agent": {userAgent}}, nil, logger),
			Store:   store, Logger: logger, Now: time.Now,
			Versions: cfg.DDragon.Versions, Locales: cfg.DDragon.Locales,
			MaxRequests: 1 + cfg.DDragon.Versions*len(cfg.DDragon.Locales)*len(ddragon.Files),
		}
	}
	return append(out, e)
}

// client builds one provider's fetch template. Redirects to another host are
// refused: Go forwards custom headers such as X-Riot-Token on redirects.
func client(cfg config.Config, header http.Header, limiter fetch.Limiter, logger *slog.Logger) fetch.Client {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.MaxIdleConnsPerHost = 2
	transport.ResponseHeaderTimeout = cfg.HTTPTimeout
	c := fetch.Client{
		HTTP: &http.Client{
			Timeout:   cfg.HTTPTimeout,
			Transport: transport,
			CheckRedirect: func(req *http.Request, via []*http.Request) error {
				if len(via) >= 3 || req.URL.Host != via[0].URL.Host || req.URL.Scheme != "https" {
					return http.ErrUseLastResponse
				}
				return nil
			},
		},
		Header:     header,
		MaxBody:    cfg.MaxBody,
		MaxRetries: 3,
		BaseDelay:  2 * time.Second,
		MaxDelay:   time.Minute,
		Logger:     logger,
	}
	if limiter != nil {
		c.Limiter = limiter
	}
	return c
}
