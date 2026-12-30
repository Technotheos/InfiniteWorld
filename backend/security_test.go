package main

// Regression tests for the OWASP Top 10 audit. Each one failed before its fix.

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// A01: a freed username must not inherit the old owner's direct messages.
func TestReusedUsernameCannotReadOldDMs(t *testing.T) {
	profileSetup(t)
	_, aliceTok := userWithPassword(t, "sec_alice", "correct horse battery")
	userWithPassword(t, "sec_bob", "correct horse battery")
	room := dmRoomID("sec_alice", "sec_bob")
	if err := chatStore().SaveChat(context.Background(), []chatRecord{
		{Room: room, Sender: "sec_bob", Content: "private secret", At: time.Now()},
	}); err != nil {
		t.Fatal(err)
	}
	time.Sleep(5 * time.Millisecond)
	w := do(UsernameHandler, formReq(http.MethodPost, "/api/me/username", aliceTok,
		url.Values{"username": {"sec_alice2"}, "password": {"correct horse battery"}}))
	if w.Code != 200 {
		t.Fatalf("rename: %d %s", w.Code, w.Body)
	}
	_, mallory := userWithPassword(t, "sec_alice", "correct horse battery") // takes the freed name
	w = do(ChatHistoryHandler, formReq(http.MethodGet,
		"/api/chat/history?room_id="+room+"&with=sec_bob", mallory, nil))
	if strings.Contains(w.Body.String(), "private secret") {
		t.Fatalf("new owner of the name read the old DM: %s", w.Body)
	}
}

// A01: a freed username must not inherit a place in a private studio.
func TestRenameDoesNotLeaveStudioAccessBehind(t *testing.T) {
	h := NewStudioHub()
	r := newStudioRoom("ABCDEFGHJK", h, "sec_host", true)
	h.rooms[r.code] = r
	r.invited["sec_guest"] = time.Now()
	r.banned["sec_troll"] = true
	h.renameUser("sec_host", "sec_host2")
	h.renameUser("sec_guest", "sec_guest2")
	h.renameUser("sec_troll", "sec_troll2")
	no := func() bool { return false }
	for _, stale := range []string{"sec_host", "sec_guest"} {
		if r.mayJoinLocked(stale, no) == nil {
			t.Errorf("freed name %q still gets into the private studio", stale)
		}
	}
	for _, moved := range []string{"sec_host2", "sec_guest2"} {
		if err := r.mayJoinLocked(moved, no); err != nil {
			t.Errorf("%q lost access: %v", moved, err)
		}
	}
	if !r.banned["sec_troll2"] {
		t.Error("renaming escapes a ban")
	}
}

// A01: a reverse proxy missing from TRUSTED_PROXIES must not turn every visitor into localhost.
func TestAdminRefusesUnknownProxy(t *testing.T) {
	profileSetup(t)
	_, tok := mkUser(t, "sec_admin", RoleAdmin)
	r := formReq(http.MethodGet, "/api/admin/users", tok, nil)
	r.RemoteAddr = "127.0.0.1:5000"
	r.Header.Set("X-Forwarded-For", "203.0.113.9")
	if w := do(AdminUsersHandler, r); w.Code != http.StatusNotFound {
		t.Fatalf("got %d, want 404", w.Code)
	}
}

// A07: one IPv6 subscriber owns a /64 and must not get a fresh budget per address.
func TestRateLimitGroupsIPv6(t *testing.T) {
	rl := newRateLimiter(2, time.Minute)
	ok := 0
	for i := 1; i <= 10; i++ {
		if rl.allow(fmt.Sprintf("2001:db8:1:2::%x", i)) {
			ok++
		}
	}
	if ok != 2 {
		t.Fatalf("%d requests allowed, want 2", ok)
	}
}

// A07: the failed-login table must not grow without limit.
func TestLoginTrackerIsBounded(t *testing.T) {
	lt := newLoginTracker()
	for i := 0; i < 60000; i++ {
		lt.fail(fmt.Sprintf("user%d", i))
	}
	if len(lt.m) > 50001 {
		t.Fatalf("%d entries kept", len(lt.m))
	}
}

// A09: anonymous requests must not be able to fill the append-only audit table.
func TestDeniedAdminProbesDoNotFloodAudit(t *testing.T) {
	profileSetup(t)
	count := func() int {
		evs, _ := userStore().AuditList(context.Background(), AuditFilter{ActionPrefix: "admin.ip_denied", Limit: 200})
		n := 0
		for _, e := range evs {
			if e.IP == "198.51.100.77" {
				n++
			}
		}
		return n
	}
	for i := 0; i < 100; i++ {
		r := httptest.NewRequest(http.MethodGet, "/api/admin/users", nil)
		r.RemoteAddr = "198.51.100.77:1"
		do(AdminUsersHandler, r)
	}
	if n := count(); n > 10 {
		t.Fatalf("%d audit rows from one address", n)
	}
}

// A05/A08 (audit 001): a decoder must not see server files or other processes.
func TestMediaSandboxHidesServerFiles(t *testing.T) {
	initStudioTools()
	if studioBin.bwrap == "" {
		t.Skip("needs ffmpeg and a working bubblewrap")
	}
	dir := t.TempDir()
	secret := filepath.Join(dir, ".env")
	input := filepath.Join(dir, "input")
	for _, p := range []string{secret, input} {
		if err := os.WriteFile(p, []byte("x"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	script := fmt.Sprintf("test -r %s && ! test -e %s && ! test -e /proc/%d", input, secret, os.Getpid())
	cmd := studioBin.sandboxed(context.Background(), dir, []string{input}, nil, "sh", "-c", script)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("sandbox leaks: %v %s", err, out)
	}
}

// The sandbox must still let real conversions through.
func TestMediaSandboxStillConverts(t *testing.T) {
	initStudioTools()
	if studioBin.bwrap == "" {
		t.Skip("needs ffmpeg and a working bubblewrap")
	}
	dir := t.TempDir()
	wav, pic := filepath.Join(dir, "a.wav"), filepath.Join(dir, "c.png")
	for out, src := range map[string]string{wav: "sine=duration=1", pic: "color=c=red:s=64x64:d=0.04"} {
		if b, err := exec.Command(studioBin.ffmpeg, "-loglevel", "error", "-f", "lavfi", "-i", src, "-frames:v", "1", "-y", out).CombinedOutput(); err != nil {
			t.Fatalf("fixture: %v %s", err, b)
		}
	}
	ctx := context.Background()
	if err := studioBin.probe(ctx, dir, wav, kindWAV, 60); err != nil {
		t.Fatal("probe:", err)
	}
	if _, err := studioBin.transcode(ctx, dir, wav, filepath.Join(dir, "out.m4a"), kindWAV, 60); err != nil {
		t.Fatal("transcode:", err)
	}
	if err := studioBin.cover(ctx, dir, pic, filepath.Join(dir, "out.jpg"), "png"); err != nil {
		t.Fatal("cover:", err)
	}
}
