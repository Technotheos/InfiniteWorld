package main

import (
	"context"
	"fmt"
	"html"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"sync"
	"time"
)

// ---------------------------------------------------------------------------
// Link previews (Open Graph).
//
//	GET /og/<app path>     e.g. /og/u/alice, /og/lab/trace/beacon, /og/r/ABCDE
//
// A single-page app cannot answer a link-preview bot: the bot does not run JavaScript, so every URL would
// get the same generic card. Put this in front of the app for crawlers only (see the nginx example in
// SECURITY.md) and each public page gets its own title and description.
//
// What a preview may say:
//   - Public pages (a profile that allows being found, a Trace Lab case, the labs): a title and a short,
//     spoiler-free description.
//   - Everything that is or contains a credential (/r/CODE, /studio/CODE, /invite/TOKEN) and any page
//     that does not exist: ONE generic card, with noindex. It never echoes the code, never says whether the
//     room exists, who is in it, what map it plays, or who made it. The answer is the same 200 either way.
// ---------------------------------------------------------------------------

type ogPage struct {
	Title   string
	Desc    string
	Path    string // the public app path for og:url, or "" when nothing about the URL may be repeated
	Private bool
}

var (
	ogCaseRe = regexp.MustCompile(`^[a-z0-9-]{1,40}$`)

	// The Trace Lab cases. Keep in step with frontend/src/trace-lab/cases. Spoiler-free on purpose.
	ogTraceCases = map[string][2]string{
		"quiet-employee":   {"The Quiet Employee", "Disk forensics"},
		"beacon":           {"Beacon", "Network forensics"},
		"ghost-memory":     {"Ghost in the Memory", "Memory forensics"},
		"golden-ticket":    {"Golden Ticket", "Windows and Active Directory forensics"},
		"cloud-leak":       {"Cloud Leak", "Cloud forensics"},
		"follow-the-money": {"Follow the Money", "Blockchain forensics"},
		"full-intrusion":   {"Full Intrusion", "A finale that uses every kind of evidence"},
	}

	publicAppOnce sync.Once
	publicApp     string
)

// publicAppURL is PUBLIC_APP_URL (scheme://host[:port], no path), or "" if unset or malformed.
func publicAppURL() string {
	publicAppOnce.Do(func() {
		raw := strings.TrimRight(strings.TrimSpace(os.Getenv("PUBLIC_APP_URL")), "/")
		u, err := url.Parse(raw)
		if raw == "" || err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" || u.Path != "" || u.RawQuery != "" || u.User != nil {
			return
		}
		publicApp = u.Scheme + "://" + u.Host
	})
	return publicApp
}

var ogGeneric = ogPage{
	Title: "Infinite World",
	Desc:  "Games, labs and a music studio. Jump in with friends.",
	Path:  "/",
}

var ogInvited = ogPage{
	Title:   "You're invited to Infinite World",
	Desc:    "Open the link to join. You'll need to sign in.",
	Private: true,
}

func ogFor(ctx context.Context, p string) ogPage {
	p = strings.TrimRight(p, "/")
	parts := strings.Split(strings.TrimPrefix(p, "/"), "/")
	switch {
	case len(parts) >= 1 && (parts[0] == "r" || parts[0] == "invite" || (parts[0] == "studio" && len(parts) > 1)):
		return ogInvited // credential pages, and anything under them: never anything specific
	case p == "" || p == "/":
		return ogGeneric
	case len(parts) == 2 && parts[0] == "u":
		name := strings.ToLower(parts[1])
		if !socialNameRe.MatchString(name) {
			return ogGeneric
		}
		cctx, cancel := context.WithTimeout(ctx, 3*time.Second)
		defer cancel()
		card, err := socialStore().Card(cctx, name)
		// Only someone who allows being found by everyone gets a named preview; for anyone else (or no
		// one at all) the card is the generic one, so previews cannot be used to test whether a name exists.
		if err != nil || card.Privacy.Find != policyEveryone {
			return ogGeneric
		}
		return ogPage{
			Title: card.Username + " on Infinite World",
			Desc:  "See " + card.Username + "'s profile on Infinite World: games, labs and a music studio.",
			Path:  "/u/" + card.Username,
		}
	case p == "/lab/trace":
		return ogPage{Title: "Trace Lab · Infinite World", Desc: "Digital forensics. The breach already happened: rebuild the attack from the evidence.", Path: p}
	case len(parts) == 3 && parts[0] == "lab" && parts[1] == "trace" && ogCaseRe.MatchString(parts[2]):
		if c, ok := ogTraceCases[parts[2]]; ok {
			return ogPage{Title: c[0] + " · Trace Lab", Desc: c[1] + ". Rebuild what the attacker did from the raw evidence.", Path: p}
		}
		return ogGeneric
	case p == "/lab/chain":
		return ogPage{Title: "Chain Security Lab · Infinite World", Desc: "Hands-on missions in web and chain security.", Path: p}
	case p == "/lab/teardown":
		return ogPage{Title: "The Teardown Bay · Infinite World", Desc: "Reverse engineering. Take a sealed program apart, build a model of how it works, and prove it.", Path: p}
	case p == "/lab/ai":
		return ogPage{Title: "AI Lab · Infinite World", Desc: "See how a neural network learns, step by step.", Path: p}
	case p == "/studio":
		return ogPage{Title: "Starship Studio · Infinite World", Desc: "Make beats with friends in real time.", Path: p}
	}
	return ogGeneric
}

func renderOG(pg ogPage) string {
	e := html.EscapeString
	base := publicAppURL()
	var extra strings.Builder
	if base != "" {
		if pg.Path != "" && !pg.Private {
			fmt.Fprintf(&extra, "<meta property=\"og:url\" content=\"%s\">\n", e(base+pg.Path))
		}
		fmt.Fprintf(&extra, "<meta property=\"og:image\" content=\"%s\">\n<meta name=\"twitter:image\" content=\"%s\">\n", e(base+"/og-default.png"), e(base+"/og-default.png"))
	}
	robots := "index, follow"
	if pg.Private {
		robots = "noindex, nofollow"
	}
	home := "/"
	if base != "" {
		home = base + "/"
	}
	return fmt.Sprintf(`<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<title>%s</title>
<meta name="robots" content="%s">
<meta name="description" content="%s">
<meta property="og:site_name" content="Infinite World">
<meta property="og:type" content="website">
<meta property="og:title" content="%s">
<meta property="og:description" content="%s">
%s<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="%s">
<meta name="twitter:description" content="%s">
</head><body><p><a href="%s">Open Infinite World</a></p></body></html>
`, e(pg.Title), robots, e(pg.Desc), e(pg.Title), e(pg.Desc), extra.String(), e(pg.Title), e(pg.Desc), e(home))
}

// ShareHandler serves the preview page. It is public (bots have no login) and read-only.
func ShareHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if !apiLimiter.allow(clientIP(r)) {
		w.Header().Set("Retry-After", "60")
		http.Error(w, "Too many requests", http.StatusTooManyRequests)
		return
	}
	pg := ogFor(r.Context(), strings.TrimPrefix(r.URL.Path, "/og"))
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
	if pg.Private {
		h.Set("Cache-Control", "no-store")
	} else {
		h.Set("Cache-Control", "public, max-age=300")
	}
	w.WriteHeader(http.StatusOK)
	if r.Method == http.MethodGet {
		_, _ = fmt.Fprint(w, renderOG(pg))
	}
}
