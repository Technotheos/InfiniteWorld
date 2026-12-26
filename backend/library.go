package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// ---------------------------------------------------------------------------
// The shared song library. A song someone chooses to share is checked and
// re-encoded by the same sandboxed pipeline as Studio uploads, stored in
// STUDIO_DATA_DIR/library, and listed in every signed-in player's music list.
// It stays until its owner (or a moderator) removes it.
//
//	GET  /api/library                 -> the songs
//	POST /api/library/upload          multipart: title artist declare file
//	POST /api/library/delete   id     owner, or users.disable
//	GET  /api/library/url?id=         -> a signed URL for the player
//	GET  /api/library/media/<id>?u&e&s
// ---------------------------------------------------------------------------

const (
	libMaxUpload = 40 << 20
	libMaxSecs   = 12 * 60
	libUserBytes = 1 << 30 // per person
	libUserSongs = 200
	libTotalMB   = 5120 // whole library (LIBRARY_MAX_MB)
	libURLTTL    = 6 * time.Hour
)

type libSong struct {
	ID       string
	Owner    string
	Title    string
	Artist   string
	Hash     string // of the upload, so sharing the same file twice does not duplicate it
	Bytes    int64
	DurMs    int
	HasCover bool
	AddedAt  time.Time
}

type songLibrary struct {
	mu    sync.Mutex
	dir   string
	songs map[string]libSong
	slots chan struct{} // songs being encoded at once
}

var (
	libUploadLimiter = newRateLimiter(100, time.Hour).named("http.library_upload")
	errLibFull       = errors.New("the song library is full; remove a song first")
)

func (l *songLibrary) path(id string) string      { return filepath.Join(l.dir, id+".m4a") }
func (l *songLibrary) coverPath(id string) string { return filepath.Join(l.dir, id+".jpg") }

func (l *songLibrary) saveLocked() error {
	b, err := json.Marshal(l.songs)
	if err != nil {
		return err
	}
	return writeFileAtomic(filepath.Join(l.dir, "index.json"), b)
}

func openSongLibrary(dir string) (*songLibrary, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	l := &songLibrary{dir: dir, songs: map[string]libSong{}, slots: make(chan struct{}, 2)}
	b, err := os.ReadFile(filepath.Join(dir, "index.json"))
	if os.IsNotExist(err) {
		return l, nil
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(b, &l.songs); err != nil {
		return nil, fmt.Errorf("index.json is unreadable: %w", err)
	}
	return l, nil
}

func registerLibrary(mux *http.ServeMux) error {
	l, err := openSongLibrary(filepath.Join(studioStore.root(), "library"))
	if err != nil {
		return err
	}
	onRename = append(onRename, l.renameUser)
	mux.HandleFunc("/api/library", AuthMiddleware(l.handleList))
	mux.HandleFunc("/api/library/upload", AuthMiddlewareLimit(libMaxUpload+(1<<20), l.handleUpload))
	mux.HandleFunc("/api/library/delete", AuthMiddleware(l.handleDelete))
	mux.HandleFunc("/api/library/url", AuthMiddleware(l.handleURL))
	mux.HandleFunc("/api/library/media/", l.handleMedia)
	mux.HandleFunc("/api/library/cover/", l.handleCover)
	return nil
}

func (l *songLibrary) renameUser(oldName, newName string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	for id, s := range l.songs {
		if s.Owner == oldName {
			s.Owner = newName
			l.songs[id] = s
		}
	}
	if err := l.saveLocked(); err != nil {
		log.Printf("[LIBRARY] save: %v", err)
	}
}

// roomLocked says whether this person may add `add` more bytes.
func (l *songLibrary) roomLocked(owner string, add int64) bool {
	total := int64(libTotalMB)
	if v, err := strconv.Atoi(os.Getenv("LIBRARY_MAX_MB")); err == nil && v > 0 {
		total = int64(v)
	}
	var all, mine int64
	n := 0
	for _, s := range l.songs {
		all += s.Bytes
		if s.Owner == owner {
			mine += s.Bytes
			n++
		}
	}
	return n < libUserSongs && mine+add <= libUserBytes && all+add <= total<<20
}

type libRow struct {
	ID     string `json:"id"`
	Title  string `json:"title"`
	Artist string `json:"artist"`
	Owner  string `json:"owner"`
	DurMs  int    `json:"dur_ms"`
	Mine   bool   `json:"mine"`
	Cover  string `json:"cover,omitempty"` // signed link, when the song has a picture
}

func (s libSong) row(me string) libRow {
	r := libRow{ID: s.ID, Title: s.Title, Artist: s.Artist, Owner: s.Owner, DurMs: s.DurMs, Mine: s.Owner == me}
	if s.HasCover {
		e := strconv.FormatInt(time.Now().Add(libURLTTL).Unix(), 10)
		r.Cover = fmt.Sprintf("/api/library/cover/%s?u=%s&e=%s&s=%s", s.ID, me, e, studioMAC("librarycover", s.ID, me, e))
	}
	return r
}

// sniffCover names the decoder for a JPEG, PNG or WebP picture.
func sniffCover(b []byte) (string, bool) {
	switch {
	case len(b) > 4 && b[0] == 0xFF && b[1] == 0xD8 && b[2] == 0xFF:
		return "mjpeg", true
	case len(b) > 8 && string(b[1:4]) == "PNG":
		return "png", true
	case len(b) > 12 && string(b[0:4]) == "RIFF" && string(b[8:12]) == "WEBP":
		return "webp", true
	}
	return "", false
}

// storeCover re-encodes the picture next to the song. A bad picture is dropped quietly: the song still plays.
func (l *songLibrary) storeCover(ctx context.Context, id string, pic []byte) bool {
	dec, ok := sniffCover(pic)
	if !ok {
		return false
	}
	tmp, err := studioStore.tmpFile()
	if err != nil {
		return false
	}
	in := tmp.Name()
	defer os.Remove(in)
	_, werr := tmp.Write(pic)
	tmp.Close()
	if werr != nil {
		return false
	}
	if err := studioBin.cover(ctx, filepath.Dir(in), in, l.coverPath(id), dec); err != nil {
		os.Remove(l.coverPath(id))
		return false
	}
	return true
}

func (l *songLibrary) handleList(w http.ResponseWriter, r *http.Request) {
	me := UsernameFrom(r)
	l.mu.Lock()
	all := make([]libSong, 0, len(l.songs))
	for _, s := range l.songs {
		all = append(all, s)
	}
	l.mu.Unlock()
	sort.Slice(all, func(i, j int) bool { return all[i].AddedAt.Before(all[j].AddedAt) })
	out := make([]libRow, len(all))
	for i, s := range all {
		out[i] = s.row(me)
	}
	writeJSON(w, http.StatusOK, map[string]any{"songs": out})
}

// sniffSong accepts everything the Studio does, plus M4A.
func sniffSong(head []byte) (audioKind, bool) {
	if len(head) >= 12 && string(head[4:8]) == "ftyp" {
		return kindM4A, true
	}
	return sniffAudio(head)
}

// encode runs the same checks as a Studio upload and writes the re-encoded song to out.
func (l *songLibrary) encode(ctx context.Context, raw, out string) (int, error) {
	f, err := os.Open(raw)
	if err != nil {
		return 0, errStudioBad
	}
	head := make([]byte, 64)
	n, _ := io.ReadFull(f, head)
	f.Close()
	kind, ok := sniffSong(head[:n])
	if !ok {
		return 0, errors.New("that file is not a supported audio format (MP3, M4A, WAV, OGG, FLAC or WebM only)")
	}
	if err := studioBin.scan(ctx, raw); err != nil {
		return 0, err
	}
	tmp := filepath.Dir(raw)
	if err := studioBin.probe(ctx, tmp, raw, kind, libMaxSecs); err != nil {
		return 0, err
	}
	return studioBin.transcode(ctx, tmp, raw, out, kind, libMaxSecs)
}

func (l *songLibrary) handleUpload(w http.ResponseWriter, r *http.Request) {
	if !postOnly(w, r) {
		return
	}
	rc := http.NewResponseController(w)
	_ = rc.SetReadDeadline(time.Now().Add(180 * time.Second))
	_ = rc.SetWriteDeadline(time.Now().Add(300 * time.Second))

	me := UsernameFrom(r)
	if !libUploadLimiter.allow(me) {
		writeError(w, http.StatusTooManyRequests, "That is a lot of uploads. Try again in a little while.")
		return
	}
	if !studioBin.ready() {
		writeError(w, http.StatusServiceUnavailable, "Sharing needs ffmpeg on the server, and it is not available.")
		return
	}
	mr, err := r.MultipartReader()
	if err != nil {
		writeError(w, http.StatusBadRequest, "Expected a multipart upload.")
		return
	}
	fields := map[string]string{}
	var raw, hash string
	var pic []byte
	defer func() {
		if raw != "" {
			os.Remove(raw)
		}
	}()
	for {
		part, err := mr.NextPart()
		if err == io.EOF {
			break
		}
		if err != nil {
			writeError(w, http.StatusBadRequest, "The upload was cut off.")
			return
		}
		if part.FormName() == "cover" { // before the file, so it is read ahead of the audio
			pic, _ = io.ReadAll(io.LimitReader(part, 2<<20))
			continue
		}
		if name := part.FormName(); name != "file" {
			b, _ := io.ReadAll(io.LimitReader(part, 512))
			if name == "title" || name == "artist" || name == "declare" {
				fields[name] = string(b)
			}
			continue
		}
		if fields["declare"] != "1" { // checked before a byte is written
			writeError(w, http.StatusBadRequest, "Please confirm you have the right to share this song.")
			return
		}
		tmp, err := studioStore.tmpFile()
		if err != nil {
			writeError(w, http.StatusInternalServerError, "Could not store the upload.")
			return
		}
		raw = tmp.Name()
		sum := sha256.New()
		n, cerr := io.Copy(io.MultiWriter(tmp, sum), io.LimitReader(part, libMaxUpload+1))
		tmp.Close()
		if cerr != nil || n == 0 {
			writeError(w, http.StatusBadRequest, "The upload was empty or cut off.")
			return
		}
		if n > libMaxUpload {
			writeError(w, http.StatusRequestEntityTooLarge, "That file is too large (40 MB at most).")
			return
		}
		hash = hex.EncodeToString(sum.Sum(nil))
		break
	}
	if raw == "" {
		writeError(w, http.StatusBadRequest, "No audio file in the upload.")
		return
	}

	l.mu.Lock()
	for id, s := range l.songs {
		if s.Owner == me && s.Hash == hash {
			l.mu.Unlock()
			if !s.HasCover && len(pic) > 0 && l.storeCover(r.Context(), id, pic) { // an earlier upload had no picture
				l.mu.Lock()
				s.HasCover = true
				l.songs[id] = s
				_ = l.saveLocked()
				l.mu.Unlock()
			}
			writeJSON(w, http.StatusOK, s.row(me))
			return
		}
	}
	ok := l.roomLocked(me, 0)
	l.mu.Unlock()
	if !ok {
		writeError(w, http.StatusInsufficientStorage, capitalize(errLibFull.Error())+".")
		return
	}

	select {
	case l.slots <- struct{}{}:
		defer func() { <-l.slots }()
	case <-r.Context().Done():
		return
	}
	id := randHex(16)
	ms, err := l.encode(r.Context(), raw, l.path(id))
	if err != nil {
		os.Remove(l.path(id))
		writeError(w, http.StatusUnprocessableEntity, capitalize(err.Error())+".")
		return
	}
	st, err := os.Stat(l.path(id))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Could not store the song.")
		return
	}
	title := stripText(fields["title"], 80, false)
	if title == "" {
		title = "Untitled"
	}
	song := libSong{ID: id, Owner: me, Title: title, Artist: stripText(fields["artist"], 80, false),
		Hash: hash, Bytes: st.Size(), DurMs: ms, AddedAt: time.Now()}
	song.HasCover = len(pic) > 0 && l.storeCover(r.Context(), id, pic)

	l.mu.Lock()
	defer l.mu.Unlock()
	if !l.roomLocked(me, song.Bytes) {
		os.Remove(l.path(id))
		os.Remove(l.coverPath(id))
		writeError(w, http.StatusInsufficientStorage, capitalize(errLibFull.Error())+".")
		return
	}
	l.songs[id] = song
	if err := l.saveLocked(); err != nil {
		delete(l.songs, id)
		os.Remove(l.path(id))
		os.Remove(l.coverPath(id))
		writeError(w, http.StatusInternalServerError, "Could not store the song.")
		return
	}
	auditOK(r, "library.upload", id, map[string]any{"bytes": song.Bytes, "dur_ms": ms})
	writeJSON(w, http.StatusCreated, song.row(me))
}

func (l *songLibrary) get(id string) (libSong, bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	s, ok := l.songs[id]
	return s, ok
}

func (l *songLibrary) handleDelete(w http.ResponseWriter, r *http.Request) {
	if !postOnly(w, r) {
		return
	}
	me := UsernameFrom(r)
	id := r.PostFormValue("id")
	l.mu.Lock()
	defer l.mu.Unlock()
	s, ok := l.songs[id]
	if !ok || (s.Owner != me && !AuthFrom(r).Role.Can(PermUsersDisable)) {
		writeError(w, http.StatusNotFound, "Not found.")
		return
	}
	delete(l.songs, id)
	if err := l.saveLocked(); err != nil {
		l.songs[id] = s
		writeError(w, http.StatusInternalServerError, "Could not remove the song.")
		return
	}
	os.Remove(l.path(id))
	os.Remove(l.coverPath(id))
	auditOK(r, "library.delete", id, map[string]any{"owner": s.Owner})
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (l *songLibrary) handleURL(w http.ResponseWriter, r *http.Request) {
	me := UsernameFrom(r)
	id := r.URL.Query().Get("id")
	if _, ok := l.get(id); !ok {
		writeError(w, http.StatusNotFound, "Not found.")
		return
	}
	e := strconv.FormatInt(time.Now().Add(libURLTTL).Unix(), 10)
	url := fmt.Sprintf("/api/library/media/%s?u=%s&e=%s&s=%s", id, me, e, studioMAC("library", id, me, e))
	writeJSON(w, http.StatusOK, map[string]any{"url": url, "ttl": int(libURLTTL.Seconds())})
}

func (l *songLibrary) handleMedia(w http.ResponseWriter, r *http.Request) {
	setSecurityHeaders(w)
	applyCORS(w, r)
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		writeError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	id := strings.TrimPrefix(r.URL.Path, "/api/library/media/")
	q := r.URL.Query()
	user, e := q.Get("u"), q.Get("e")
	exp, err := strconv.ParseInt(e, 10, 64)
	if err != nil || time.Now().Unix() > exp || !macEqual(studioMAC("library", id, user, e), q.Get("s")) || !userExists(r.Context(), user) {
		writeError(w, http.StatusForbidden, "Link expired.")
		return
	}
	if _, ok := l.get(id); !ok {
		writeError(w, http.StatusNotFound, "Not found.")
		return
	}
	f, err := os.Open(l.path(id))
	if err != nil {
		writeError(w, http.StatusNotFound, "Not found.")
		return
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		writeError(w, http.StatusNotFound, "Not found.")
		return
	}
	_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(10 * time.Minute))
	hd := w.Header()
	hd.Set("Content-Type", "audio/mp4")
	hd.Set("X-Content-Type-Options", "nosniff")
	hd.Set("Cache-Control", "private, no-store")
	hd.Set("Cross-Origin-Resource-Policy", "cross-origin") // the app and the API are on different origins
	http.ServeContent(w, r, "", st.ModTime(), f)
}

func (l *songLibrary) handleCover(w http.ResponseWriter, r *http.Request) {
	setSecurityHeaders(w)
	applyCORS(w, r)
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		writeError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	id := strings.TrimPrefix(r.URL.Path, "/api/library/cover/")
	q := r.URL.Query()
	user, e := q.Get("u"), q.Get("e")
	exp, err := strconv.ParseInt(e, 10, 64)
	if err != nil || time.Now().Unix() > exp || !macEqual(studioMAC("librarycover", id, user, e), q.Get("s")) || !userExists(r.Context(), user) {
		writeError(w, http.StatusForbidden, "Link expired.")
		return
	}
	if s, ok := l.get(id); !ok || !s.HasCover {
		writeError(w, http.StatusNotFound, "Not found.")
		return
	}
	f, err := os.Open(l.coverPath(id))
	if err != nil {
		writeError(w, http.StatusNotFound, "Not found.")
		return
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		writeError(w, http.StatusNotFound, "Not found.")
		return
	}
	hd := w.Header()
	hd.Set("Content-Type", "image/jpeg")
	hd.Set("X-Content-Type-Options", "nosniff")
	hd.Set("Cache-Control", "private, max-age=3600")
	hd.Set("Cross-Origin-Resource-Policy", "cross-origin")
	http.ServeContent(w, r, "", st.ModTime(), f)
}
