package main

import (
	"strings"
	"testing"
	"time"
)

func TestInviteIsSingleUseAndExpires(t *testing.T) {
	s := &inviteStore{m: map[string]*invite{}}
	now := time.Now()
	tok, ok := s.mint("game", "ABCDEFGHJK", "alice", now)
	if !ok || len(tok) != 32 {
		t.Fatalf("mint: ok=%v len=%d", ok, len(tok))
	}
	for k := range s.m {
		if strings.Contains(k, tok) {
			t.Fatal("the token itself must not be stored")
		}
	}
	if _, ok := s.consume(tok, now); !ok {
		t.Fatal("first use should work")
	}
	if _, ok := s.consume(tok, now); ok {
		t.Fatal("an invite must not work twice")
	}
	tok2, _ := s.mint("studio", "ABCDEFGHJK", "alice", now)
	if _, ok := s.consume(tok2, now.Add(inviteTTL+time.Second)); ok {
		t.Fatal("an expired invite must not work")
	}
	if _, ok := s.consume(tok2, now); ok {
		t.Fatal("an expired invite is gone after the failed attempt")
	}
}

func TestInviteLimitPerRoom(t *testing.T) {
	s := &inviteStore{m: map[string]*invite{}}
	now := time.Now()
	for i := 0; i < inviteMaxLive; i++ {
		if _, ok := s.mint("game", "ROOM123456", "alice", now); !ok {
			t.Fatalf("mint %d refused too early", i)
		}
	}
	if _, ok := s.mint("game", "ROOM123456", "alice", now); ok {
		t.Fatal("too many open invitations should be refused")
	}
}

func TestFailGuardLocksAndRecovers(t *testing.T) {
	g := newFailGuard(3, time.Minute, 50*time.Millisecond)
	g.fail("k")
	g.fail("k")
	if g.blocked("k") {
		t.Fatal("blocked too early")
	}
	g.fail("k")
	if !g.blocked("k") {
		t.Fatal("should be blocked after 3 failures")
	}
	if g.blocked("other") {
		t.Fatal("one key must not block another")
	}
	time.Sleep(80 * time.Millisecond)
	if g.blocked("k") {
		t.Fatal("the lock should have ended")
	}
}

func TestPrivateRoomCodeExpires(t *testing.T) {
	r := newGameRoom("ABCDEFGHJK", testMap(t), false, 1)
	r.setCreator("alice")
	now := time.Now()
	if !r.mayEnter("bob", now) {
		t.Fatal("a fresh private code should admit someone")
	}
	late := now.Add(privateCodeTTL + time.Minute)
	if r.mayEnter("bob", late) {
		t.Fatal("an old private code alone must not admit a new person")
	}
	if !r.mayEnter("alice", late) {
		t.Fatal("the creator can always come back")
	}
	r.grant("bob")
	if !r.mayEnter("bob", late) {
		t.Fatal("an invited or admitted person can come back")
	}
}

func TestPublicRoomAlwaysOpen(t *testing.T) {
	r := newGameRoom("ABCDE", testMap(t), true, 1)
	if !r.mayEnter("anyone", time.Now().Add(24*time.Hour)) {
		t.Fatal("public rooms are open")
	}
}

func TestPrivateCodesAreLongEnough(t *testing.T) {
	if n := len(randomCodeN(codeLenPrivate)); n != 10 {
		t.Fatalf("private code length %d", n)
	}
	if !roomCodeRe.MatchString(randomCodeN(codeLenPrivate)) {
		t.Fatal("a private code must pass roomCodeRe")
	}
}

func TestOGNeverEchoesCredentials(t *testing.T) {
	for _, p := range []string{"/r/ABCDEFGHJK", "/studio/ABCDEFGHJK", "/invite/abcdefghijklmnopqrstuvwxyz012345", "/r/ABCDEFGHJK/extra"} {
		pg := ogFor(t.Context(), p)
		out := renderOG(pg)
		if !pg.Private || strings.Contains(out, "ABCDEFGHJK") || strings.Contains(out, "abcdefghijklmnop") || !strings.Contains(out, "noindex") {
			t.Fatalf("%s leaks or is indexable: %+v", p, pg)
		}
	}
	if pg := ogFor(t.Context(), `/lab/trace/beacon`); pg.Private || !strings.Contains(pg.Title, "Beacon") {
		t.Fatalf("a Trace Lab case should have its own preview: %+v", pg)
	}
	if out := renderOG(ogPage{Title: `<script>"x"`, Desc: "d"}); strings.Contains(out, "<script>") {
		t.Fatal("preview text must be escaped")
	}
}
