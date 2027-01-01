package main

// Goose Job extras: file persistence without PostgreSQL, XP, and voice signalling.

import (
	"context"
	"encoding/json"
	"log"
	"os"
	"path/filepath"
	"time"
)

const (
	heistSceneXP   = 20
	heistCleanXP   = 10 // no wrong moves in the scene
	heistChapterXP = 50
)

func heistFile() string {
	if dir := os.Getenv("STUDIO_DATA_DIR"); dir != "" {
		return filepath.Join(dir, "heist.json")
	}
	return ""
}

func heistLoadFile() error {
	path := heistFile()
	if path == "" {
		return nil
	}
	b, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	return json.Unmarshal(b, &heist.crews)
}

// heistSaveFile replaces the file atomically. The caller holds the heist lock.
func heistSaveFile() {
	path := heistFile()
	if path == "" {
		return
	}
	b, err := json.Marshal(heist.crews)
	if err == nil {
		err = os.WriteFile(path+".tmp", b, 0o600)
	}
	if err == nil {
		err = os.Rename(path+".tmp", path)
	}
	if err != nil {
		log.Printf("heist save: %v", err)
	}
}

// heistAward gives both players XP for a cleared scene and counts today for the one who moved.
func heistAward(ctx context.Context, c *heistCrew, mover string, xp int) {
	touchStreak(mover)
	c.XP += xp
	for _, user := range c.Players {
		if pg, ok := store.(*pgStore); ok {
			if _, err := pg.pool.Exec(ctx, `UPDATE users SET xp = xp + $2 WHERE username = $1`, user, xp); err != nil {
				log.Printf("heist xp: %v", err)
			}
			continue
		}
		memoryChat.mu.Lock()
		if memoryChat.streaks[user] == nil {
			memoryChat.streaks[user] = &memStreak{}
		}
		memoryChat.streaks[user].xp += xp
		memoryChat.mu.Unlock()
	}
}

// Voice state and pending offers/answers are short-lived and never saved. Guarded by the heist lock.
type heistVoice struct {
	On, Mic bool
}

type heistSignal struct {
	From string `json:"from"`
	Kind string `json:"kind"`
	SDP  string `json:"sdp"`
}

var (
	heistVoices  = map[string]heistVoice{}
	heistSignals = map[string][]heistSignal{}
)

func heistRTC(c *heistCrew, me, mate string, q heistReq) bool {
	mine, theirs := c.ID+"/"+me, c.ID+"/"+mate
	if q.Op == "voice" {
		heistVoices[mine] = heistVoice{On: q.On, Mic: q.On && q.Mic}
		return true
	}
	// Only between two people who have both opted in.
	if !heistVoices[mine].On || !heistVoices[theirs].On || len(q.SDP) > maxSDPBytes || (q.Kind != "offer" && q.Kind != "answer") {
		return false
	}
	queue := append(heistSignals[theirs], heistSignal{me, q.Kind, q.SDP})
	heistSignals[theirs] = queue[max(0, len(queue)-4):]
	return true
}

func heistVoiceView(c *heistCrew, me, mate string, v map[string]any) {
	mine, theirs := c.ID+"/"+me, c.ID+"/"+mate
	other := heistVoices[theirs]
	if time.Since(heist.seen[theirs]) > 10*time.Second {
		other = heistVoice{}
	}
	v["voice"] = map[string]any{"me": heistVoices[mine], "mate": other}
	v["signals"] = heistSignals[mine]
	delete(heistSignals, mine)
}
