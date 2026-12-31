package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
)

func main() {
	// Offline tools (replay.go): no database, no secrets.
	if len(os.Args) > 1 && (os.Args[1] == "replay" || os.Args[1] == "replay-diff") {
		if err := runReplayCLI(os.Args[1:], os.Stdout); err != nil {
			log.Fatalf("%v", err)
		}
		return
	}

	// Loads JWT_SECRET and ALLOWED_ORIGINS; refuses to start if the secret is weak/missing.
	if err := InitAuth(); err != nil {
		log.Fatalf("auth init failed: %v", err)
	}

	// Connect to PostgreSQL (users and logins are stored there).
	initCtx, cancelInit := context.WithTimeout(context.Background(), 30*time.Second)
	if err := InitStore(initCtx); err != nil {
		cancelInit()
		log.Fatalf("database: %v", err)
	}
	cancelInit()
	defer store.Close()

	// Console commands (never reachable over HTTP):
	//   go run . promote <username>   make an admin
	//   go run . demote  <username>   remove admin (refuses to remove the last one)
	if len(os.Args) > 1 {
		cliCtx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		if err := runCLI(cliCtx, os.Args[1:]); err != nil {
			log.Fatalf("%v", err)
		}
		return
	}

	manager := NewManager()
	hub, err := NewGameHub()
	if err != nil {
		log.Fatalf("game hub: %v", err)
	}
	mux := http.NewServeMux()
	if err := registerHeist(mux); err != nil {
		log.Fatalf("goose job: %v", err)
	}
	mux.HandleFunc("/api/signup", RegisterHandler)
	mux.HandleFunc("/api/login", LoginHandler)
	mux.HandleFunc("/api/auth/refresh", RefreshHandler)
	mux.HandleFunc("/api/auth/logout", LogoutHandler)
	mux.HandleFunc("/api/auth/logout-all", LogoutAllHandler)
	mux.HandleFunc("/api/auth/sessions", SessionsHandler)
	mux.HandleFunc("/api/auth/sessions/revoke", SessionRevokeHandler)
	mux.HandleFunc("/api/admin/users", AdminUsersHandler)
	mux.HandleFunc("/api/admin/users/role", AdminRoleHandler)
	mux.HandleFunc("/api/admin/users/disable", AdminDisableHandler)
	mux.HandleFunc("/api/admin/users/enable", AdminEnableHandler)
	mux.HandleFunc("/api/admin/users/revoke", AdminRevokeHandler)
	mux.HandleFunc("/api/admin/audit", AdminAuditHandler)
	mux.HandleFunc("/api/admin/telemetry", AdminTelemetryHandler)
	mux.HandleFunc("/api/me", MeHandler)
	mux.HandleFunc("/api/me/profile", BioHandler)
	mux.HandleFunc("/api/me/avatar", AvatarUploadHandler)
	mux.HandleFunc("/api/me/avatar/remove", AvatarRemoveHandler)
	mux.HandleFunc("/api/me/username", UsernameHandler)
	mux.HandleFunc("/api/me/password", PasswordHandler)
	mux.HandleFunc("/api/avatar/", PublicAvatarHandler)
	mux.HandleFunc("/api/user", UserCardHandler)
	mux.HandleFunc("/api/user/people", PeopleHandler)
	mux.HandleFunc("/api/follow", FollowHandler)
	mux.HandleFunc("/api/unfollow", UnfollowHandler)
	mux.HandleFunc("/api/me/friends", FriendsHandler)
	mux.HandleFunc("/api/me/privacy", PrivacyHandler)
	mux.HandleFunc("/api/users/search", UserSearchHandler)
	mux.HandleFunc("/api/dm/open", DMOpenHandler)
	mux.HandleFunc("/api/chat/history", ChatHistoryHandler)
	mux.HandleFunc("/api/me/streak", StreakHandler)
	mux.HandleFunc("/ws/lobby", LobbyHandler)
	mux.HandleFunc("/ws", manager.HandleWS)
	hub.Register(mux)
	studio := NewStudioHub() // Starship Studio (studio_*.go)
	if err := studio.Register(mux); err != nil {
		log.Fatalf("studio: %v", err)
	}
	if err := registerLibrary(mux); err != nil { // shared songs (library.go)
		log.Fatalf("song library: %v", err)
	}
	if err := registerLabSync(mux); err != nil { // lab progress per account (labsync.go)
		log.Fatalf("lab progress: %v", err)
	}
	(&linkHub{games: hub, studios: studio}).Register(mux) // invitations (links.go)
	mux.HandleFunc("/og/", ShareHandler)                  // link previews for crawlers (share.go)
	addr := os.Getenv("ADDR")
	if addr == "" {
		addr = ":8080"
	}

	srv := &http.Server{
		Addr:              addr,
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second, // slowloris protection
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      10 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    16 << 10,
		// Note: these timeouts stop applying to a connection once it is
		// upgraded to a WebSocket; ws.go manages its own deadlines.
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go sessionJanitor(ctx)
	go telemetryLoop(ctx)
	go runChatJanitor(ctx)

	// The chat writer outlives ctx so it can save the last messages after the
	// server stops accepting new ones (see the shutdown block below).
	writerCtx, stopWriter := context.WithCancel(context.Background())
	writerDone := make(chan struct{})
	go func() { runChatWriter(writerCtx); close(writerDone) }()
	go presenceHub.runCounts(ctx, hub)
	go studio.run(ctx)

	go func() {
		certFile, keyFile := os.Getenv("TLS_CERT_FILE"), os.Getenv("TLS_KEY_FILE")
		var err error
		if certFile != "" && keyFile != "" {
			log.Printf("🚀 Infinite World's Backend Engine listening on %s (TLS)", addr)
			err = srv.ListenAndServeTLS(certFile, keyFile)
		} else {
			log.Printf("⚠️  Listening on %s WITHOUT TLS. Run behind an HTTPS/WSS reverse proxy in production.", addr)
			err = srv.ListenAndServe()
		}
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatal(err)
		}
	}()

	<-ctx.Done()
	log.Println("shutting down...")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		log.Printf("shutdown error: %v", err)
	}
	studio.saveAll() // keep the last few seconds of studio work
	flushTelemetry(context.Background())
	stopWriter()
	select {
	case <-writerDone:
	case <-time.After(5 * time.Second):
		log.Println("chat writer did not finish in time")
	}
}
