package main

// The Goose Job: a two-player heist. The server holds the truth and sends each player a private view.

import (
	"context"
	_ "embed"
	"encoding/json"
	"log"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"
)

//go:embed heist/scenes.json
var heistJSON []byte

type heistStep struct {
	ID, Title, Actor, Inside, Voice, Ask string
	Options                              []string
	Secret, Split, Cover                 bool
}

var heistData struct {
	Covers, Disguises []string
	Secrets           map[string]string
	Chapters          [][]heistStep
}

type heistMsg struct{ From, Text string }

// heistCrew is the saved record. Players[0] created it.
type heistCrew struct {
	ID, Code, Cover, CoverBy, Blunder, BlockedBy string
	Players                                      [2]string
	Inside, Chapter, Step, Answer, Seq, Stamps   int
	XP                                           int
	Ready, CoverOK, Done                         bool
	Names, Looks, Best                           map[string]string // keyed by the player they belong to / who picked
	Misses                                       map[string]int
	Notes, Chat                                  []heistMsg
	Event                                        string
	Good                                         bool
}

var heist = struct {
	sync.Mutex
	crews  map[string]*heistCrew
	seen   map[string]time.Time
	loaded bool
}{crews: map[string]*heistCrew{}, seen: map[string]time.Time{}}

func registerHeist(mux *http.ServeMux) error {
	if err := json.Unmarshal(heistJSON, &heistData); err != nil {
		return err
	}
	onRename = append(onRename, heistRename)
	mux.HandleFunc("/api/heist", AuthMiddlewareLimit(32<<10, heistHandler))
	return nil
}

// heistLoad reads saved crews once. Without PostgreSQL they live in memory only.
func heistLoad(ctx context.Context) error {
	pg, ok := store.(*pgStore)
	if heist.loaded {
		return nil
	}
	if !ok {
		err := heistLoadFile()
		heist.loaded = err == nil
		return err
	}
	if _, err := pg.pool.Exec(ctx, `CREATE TABLE IF NOT EXISTS heist_crews (id text PRIMARY KEY, data jsonb NOT NULL)`); err != nil {
		return err
	}
	rows, err := pg.pool.Query(ctx, `SELECT data FROM heist_crews`)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var b []byte
		c := &heistCrew{}
		if err := rows.Scan(&b); err != nil {
			return err
		}
		if err := json.Unmarshal(b, c); err != nil {
			return err
		}
		heist.crews[c.ID] = c
	}
	heist.loaded = rows.Err() == nil
	return rows.Err()
}

func heistSave(ctx context.Context, c *heistCrew, remove bool) {
	pg, ok := store.(*pgStore)
	if !ok {
		heistSaveFile()
		return
	}
	var err error
	if remove {
		_, err = pg.pool.Exec(ctx, `DELETE FROM heist_crews WHERE id=$1`, c.ID)
	} else {
		b, _ := json.Marshal(c)
		_, err = pg.pool.Exec(ctx, `INSERT INTO heist_crews VALUES ($1,$2) ON CONFLICT (id) DO UPDATE SET data=$2`, c.ID, b)
	}
	if err != nil {
		log.Printf("heist save: %v", err)
	}
}

func heistRename(old, name string) {
	heist.Lock()
	defer heist.Unlock()
	ctx := context.Background()
	if err := heistLoad(ctx); err != nil {
		log.Printf("heist load: %v", err)
		return
	}
	swap := func(s *string) {
		if *s == old {
			*s = name
		}
	}
	for _, c := range heist.crews {
		if c.Players[0] != old && c.Players[1] != old {
			continue
		}
		swap(&c.Players[0])
		swap(&c.Players[1])
		swap(&c.CoverBy)
		swap(&c.BlockedBy)
		for _, m := range []map[string]string{c.Names, c.Looks, c.Best} {
			if v, ok := m[old]; ok {
				m[name] = v
				delete(m, old)
			}
		}
		for _, l := range [][]heistMsg{c.Notes, c.Chat} {
			for i := range l {
				swap(&l[i].From)
			}
		}
		heistSave(ctx, c, false)
	}
}

func (c *heistCrew) slot(user string) int {
	for i, p := range c.Players {
		if p == user && user != "" {
			return i
		}
	}
	return -1
}

func (c *heistCrew) role(i int) string {
	if i == c.Inside {
		return "inside"
	}
	return "voice"
}

func (c *heistCrew) step() *heistStep {
	steps := heistData.Chapters[c.Chapter]
	if c.Step >= len(steps) {
		return nil
	}
	return &steps[c.Step]
}

// deal picks this scene's hidden answer.
func (c *heistCrew) deal() {
	if s := c.step(); s != nil && (s.Secret || s.Split) {
		c.Answer = int(uint64(randomSeed()) % uint64(len(s.Options)))
	}
}

func (c *heistCrew) say(text string, good bool) { c.Seq++; c.Event, c.Good = text, good }

func clipText(s string, n int) string {
	r := []rune(strings.TrimSpace(s))
	return string(r[:min(len(r), n)])
}

type heistReq struct {
	Op, ID, Value, Extra, Scene, Kind, SDP string
	On, Mic                                bool
}

func heistHandler(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodPost) {
		return
	}
	var q heistReq
	if err := json.NewDecoder(r.Body).Decode(&q); err != nil {
		writeError(w, http.StatusBadRequest, "Bad request")
		return
	}
	me := UsernameFrom(r)
	heist.Lock()
	defer heist.Unlock()
	if err := heistLoad(r.Context()); err != nil {
		storeUnavailable(w, "heist", err)
		return
	}

	switch q.Op {
	case "list":
		list := []map[string]any{}
		for _, c := range heist.crews {
			if i := c.slot(me); i >= 0 && c.BlockedBy == "" {
				list = append(list, map[string]any{"id": c.ID, "mate": c.Players[1-i], "chapter": c.Chapter + 1, "stamps": c.Stamps})
			}
		}
		writeJSON(w, http.StatusOK, map[string]any{"crews": list})
		return
	case "create":
		mine := 0
		for _, c := range heist.crews {
			if c.Players[0] == me && c.BlockedBy == "" {
				mine++
			}
		}
		if mine >= 10 {
			writeError(w, http.StatusConflict, "Delete an old crew first")
			return
		}
		c := &heistCrew{ID: randomCodeN(12), Code: randomCodeN(8), Players: [2]string{me}, Names: map[string]string{}, Looks: map[string]string{}, Best: map[string]string{}, Misses: map[string]int{}}
		heist.crews[c.ID] = c
		heistSave(r.Context(), c, false)
		writeJSON(w, http.StatusOK, map[string]string{"id": c.ID})
		return
	case "join":
		if guessBlocked(r, me) {
			writeError(w, http.StatusTooManyRequests, "Too many attempts")
			return
		}
		code := strings.ToUpper(strings.TrimSpace(q.Value))
		for _, c := range heist.crews {
			if c.Code != code || c.BlockedBy != "" || (c.Players[1] != "" && c.slot(me) < 0) {
				continue
			}
			blocked := slices.ContainsFunc(mapValues(heist.crews), func(o *heistCrew) bool {
				return o.BlockedBy != "" && o.slot(me) >= 0 && o.slot(c.Players[0]) >= 0
			})
			if blocked {
				break
			}
			if c.slot(me) < 0 {
				c.Players[1] = me
				heistSave(r.Context(), c, false)
			}
			writeJSON(w, http.StatusOK, map[string]string{"id": c.ID})
			return
		}
		guessFailed(r, me)
		writeError(w, http.StatusNotFound, "No open crew with that code")
		return
	}

	c := heist.crews[q.ID]
	if c == nil || c.slot(me) < 0 || c.BlockedBy != "" {
		writeError(w, http.StatusNotFound, "Crew not found") // same answer for "none" and "not yours"
		return
	}
	i := c.slot(me)
	mate := c.Players[1-i]
	heist.seen[c.ID+"/"+me] = time.Now()
	online := time.Since(heist.seen[c.ID+"/"+mate]) < time.Minute

	switch q.Op {
	case "view":
	case "voice", "rtc":
		if mate == "" || !heistRTC(c, me, mate, q) {
			writeError(w, http.StatusConflict, "Voice is not ready")
			return
		}
	case "delete":
		delete(heist.crews, c.ID)
		heistSave(r.Context(), c, true)
		writeJSON(w, http.StatusOK, map[string]bool{"gone": true})
		return
	case "block":
		if mate == "" {
			writeError(w, http.StatusConflict, "Nobody to block yet")
			return
		}
		*c = heistCrew{ID: c.ID, Players: c.Players, BlockedBy: me} // wipes the shared history
		heistSave(r.Context(), c, false)
		writeJSON(w, http.StatusOK, map[string]bool{"gone": true})
		return
	case "report":
		auditOK(r, "heist.report", mate, map[string]any{"crew": c.ID, "reason": clipText(q.Value, 200)})
	case "chat":
		if t := clipText(q.Value, 200); t != "" {
			c.Chat = append(c.Chat, heistMsg{me, t})
			c.Chat = c.Chat[max(0, len(c.Chat)-30):]
			heistSave(r.Context(), c, false)
		}
	default:
		step, chapterDone := c.Step, c.Done
		if mate == "" || !c.act(q, me, mate, i, online) {
			writeError(w, http.StatusConflict, "You can't do that right now")
			return
		}
		if q.Op == "choose" && c.Step > step {
			xp := heistSceneXP
			if c.Misses[q.Scene] == 0 {
				xp += heistCleanXP
			}
			if c.Done && !chapterDone {
				xp += heistChapterXP
			}
			heistAward(r.Context(), c, me, xp)
		}
		heistSave(r.Context(), c, false)
	}
	v := c.view(me, online)
	heistVoiceView(c, me, mate, v)
	if info, err := streakStore().StreakOf(r.Context(), me, streakDay(time.Now())); err == nil {
		v["streak"] = info
	}
	writeJSON(w, http.StatusOK, v)
}

func mapValues(m map[string]*heistCrew) []*heistCrew {
	out := make([]*heistCrew, 0, len(m))
	for _, v := range m {
		out = append(out, v)
	}
	return out
}

// act applies a game action after checking role and scene.
func (c *heistCrew) act(q heistReq, me, mate string, i int, online bool) bool {
	s := c.step()
	switch q.Op {
	case "roles": // value: inside | voice | random
		if c.Ready {
			return false
		}
		switch q.Value {
		case "inside":
			c.Inside = i
		case "voice":
			c.Inside = 1 - i
		case "random":
			c.Inside = int(uint64(randomSeed()) % 2)
		default:
			return false
		}
		c.say("Roles are set.", true)
	case "dress": // you name and disguise your partner
		name := clipText(q.Value, 20)
		if c.Ready || name == "" || !slices.Contains(heistData.Disguises, q.Extra) {
			return false
		}
		c.Names[mate], c.Looks[mate] = name, q.Extra
		c.say("A new identity has been issued.", true)
	case "cover":
		if c.Ready || !slices.Contains(heistData.Covers, q.Value) {
			return false
		}
		c.CoverOK = c.Cover == q.Value && c.CoverBy != me
		if !c.CoverOK {
			c.Cover, c.CoverBy = q.Value, me
		}
		c.say("The cover story changed.", true)
	case "start":
		if c.Ready || !c.CoverOK || c.Names[me] == "" || c.Names[mate] == "" {
			return false
		}
		c.Ready = true
		c.deal()
		c.say("The job is on.", true)
	case "choose":
		if !c.Ready || !online || s == nil || q.Scene != s.ID || s.Actor != c.role(i) {
			return false
		}
		opts := s.Options
		if s.Cover {
			opts = heistData.Covers
		}
		pick := slices.Index(opts, q.Value)
		if pick < 0 {
			return false
		}
		right := c.Answer
		if s.Cover {
			right = slices.Index(heistData.Covers, c.Cover)
		}
		if pick != right {
			c.Misses[s.ID]++
			c.say(c.Names[me]+" fumbled "+s.Title+". Jolt is delighted.", false)
			return true
		}
		c.say(c.Names[me]+" cleared "+s.Title+".", true)
		c.Step++
		c.deal()
		if c.step() == nil {
			c.Done = true
			c.Stamps++
			worst := 0
			for _, st := range heistData.Chapters[c.Chapter] {
				if n := c.Misses[st.ID]; n > worst {
					worst, c.Blunder = n, st.Title
				}
			}
		}
	case "note": // answer to the quiet question; optional
		t := clipText(q.Value, 200)
		if s == nil || q.Scene != s.ID || t == "" {
			return false
		}
		c.Notes = append(c.Notes, heistMsg{me, s.Ask + " " + t})
		c.Notes = c.Notes[max(0, len(c.Notes)-30):]
		c.say("A quiet moment was shared.", true)
	case "best":
		ok := slices.ContainsFunc(heistData.Chapters[c.Chapter], func(st heistStep) bool { return st.Title == q.Value && st.Actor == c.role(1-i) })
		if !c.Done || c.Best[me] != "" || !ok {
			return false
		}
		c.Best[me] = q.Value
		c.say("A best move was sealed.", true)
	case "next":
		if !c.Done || c.Chapter+1 >= len(heistData.Chapters) || c.Best[me] == "" || c.Best[mate] == "" {
			return false
		}
		c.Chapter, c.Step, c.Done, c.Inside = c.Chapter+1, 0, false, 1-c.Inside
		c.Best, c.Misses = map[string]string{}, map[string]int{}
		c.deal()
		c.say("The goose is gone again. Roles swapped.", false)
	default:
		return false
	}
	return true
}

// view is everything one player is allowed to know.
func (c *heistCrew) view(me string, online bool) map[string]any {
	i := c.slot(me)
	mate, role := c.Players[1-i], c.role(i)
	v := map[string]any{
		"id": c.ID, "me": me, "mate": mate, "online": online, "role": role, "secret": heistData.Secrets[role],
		"chapter": c.Chapter + 1, "chapters": len(heistData.Chapters), "stamps": c.Stamps, "xp": c.XP, "ready": c.Ready, "done": c.Done,
		"names": c.Names, "looks": c.Looks, "cover": c.Cover, "coverBy": c.CoverBy, "coverOk": c.CoverOK,
		"covers": heistData.Covers, "disguises": heistData.Disguises, "blunder": c.Blunder,
		"seq": c.Seq, "event": c.Event, "good": c.Good, "chat": c.Chat, "notes": c.Notes,
	}
	if c.Players[1] == "" {
		v["code"] = c.Code
	}
	if s := c.step(); s != nil && c.Ready {
		text := map[string]string{"inside": s.Inside, "voice": s.Voice}[role]
		if s.Secret {
			text = strings.ReplaceAll(text, "{a}", s.Options[c.Answer])
		}
		if s.Split {
			a, b, _ := strings.Cut(s.Options[c.Answer], ", ")
			text = strings.NewReplacer("{a1}", a, "{a2}", b).Replace(text)
		}
		opts := []string{}
		if s.Actor == role {
			opts = s.Options
			if s.Cover {
				opts = heistData.Covers
			}
		}
		v["scene"] = map[string]any{"id": s.ID, "title": s.Title, "text": text, "options": opts, "ask": s.Ask, "misses": c.Misses[s.ID]}
	}
	if c.Done {
		moves := []string{}
		for _, st := range heistData.Chapters[c.Chapter] {
			if st.Actor == c.role(1-i) {
				moves = append(moves, st.Title)
			}
		}
		v["moves"], v["picked"] = moves, c.Best[me] != ""
		if c.Best[me] != "" && c.Best[mate] != "" {
			v["best"] = c.Best
		}
	}
	return v
}
