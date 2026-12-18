package main

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sync"
)

// ---------------------------------------------------------------------------
// Lab progress, saved per account so it follows you to another browser.
// The browser keeps working from its own storage; this is its copy on the
// server: STUDIO_DATA_DIR/labs/<user id>.json (the id survives a rename).
//
//	GET  /api/me/labs                        -> {items: {key: value}}
//	POST /api/me/labs  {items: {key: value}} (only the keys that changed)
// ---------------------------------------------------------------------------

const (
	labMaxBody  = 1 << 20
	labMaxValue = 256 << 10
	labMaxTotal = 2 << 20
	labMaxKeys  = 100
)

var (
	labKeyRe  = regexp.MustCompile(`^iw\.(missions|chain|ai|teardown|trace)\.[a-z0-9._-]{1,60}$`)
	labUserRe = regexp.MustCompile(`^[A-Za-z0-9-]{8,64}$`)
)

type labStore struct {
	mu  sync.Mutex
	dir string
}

func registerLabSync(mux *http.ServeMux) error {
	s := &labStore{dir: filepath.Join(studioStore.root(), "labs")}
	if err := os.MkdirAll(s.dir, 0o700); err != nil {
		return err
	}
	mux.HandleFunc("/api/me/labs", AuthMiddlewareLimit(labMaxBody, s.handle))
	return nil
}

func (s *labStore) handle(w http.ResponseWriter, r *http.Request) {
	u, ok, err := userStore().ByUsername(r.Context(), UsernameFrom(r))
	if err != nil || !ok || !labUserRe.MatchString(u.ID) {
		writeError(w, http.StatusServiceUnavailable, "Could not reach your saved progress.")
		return
	}
	var in struct {
		Items map[string]string `json:"items"`
	}
	switch r.Method {
	case http.MethodGet:
	case http.MethodPost:
		if json.NewDecoder(r.Body).Decode(&in) != nil || len(in.Items) > labMaxKeys {
			writeError(w, http.StatusBadRequest, "Bad request.")
			return
		}
		for k, v := range in.Items {
			if !labKeyRe.MatchString(k) || len(v) > labMaxValue {
				writeError(w, http.StatusBadRequest, "Bad item.")
				return
			}
		}
	default:
		w.Header().Set("Allow", "GET, POST")
		writeError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	path := filepath.Join(s.dir, u.ID+".json")
	items := map[string]string{}
	b, err := os.ReadFile(path)
	if err == nil {
		err = json.Unmarshal(b, &items)
	}
	if err != nil && !os.IsNotExist(err) {
		writeError(w, http.StatusInternalServerError, "Your saved progress could not be read.")
		return
	}
	if r.Method == http.MethodGet {
		writeJSON(w, http.StatusOK, map[string]any{"items": items})
		return
	}
	for k, v := range in.Items {
		items[k] = v
	}
	total := 0
	for _, v := range items {
		total += len(v)
	}
	if len(items) > labMaxKeys || total > labMaxTotal {
		writeError(w, http.StatusInsufficientStorage, "Your saved lab progress is full.")
		return
	}
	if b, err = json.Marshal(items); err == nil {
		err = writeFileAtomic(path, b)
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Could not save your progress.")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}
