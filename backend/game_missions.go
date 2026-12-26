package main

import (
	"encoding/json"
	"fmt"
	"math/rand"
	"time"
)

// A Mission is one playable node on a map. The room (game_room.go) drives it:
// Start once, then Handle for each player action and Tick on a clock, until
// Tick reports finished. A mission never decides the final ranking itself: it
// reports a raw performance number per player (higher is better), and the room
// normalises every mission to 0-1000 so different games are comparable.
type Mission interface {
	Start(now time.Time, players []string)
	Handle(name string, raw json.RawMessage, now time.Time) bool // true if state changed
	Leave(name string)
	Tick(now time.Time) (changed, finished bool)
	Deadline() time.Time          // zero if the mission has no single deadline
	Public() any                  // visible to everyone in the room
	Private(name string) any      // visible only to that player
	Progress(name string) float64 // 0..1, drives the progress bars
	Raw() map[string]float64      // raw performance per player
	Stats() map[string]string     // one human-readable line per player
	Note() string                 // what the mission teaches / reveals at the end
}

func newMission(def *MissionDef, rng *rand.Rand) (Mission, error) {
	switch def.Kind {
	case "reaction":
		return &reactionMission{def: def, rng: rng}, nil
	case "math":
		return &mathMission{def: def, rng: rng}, nil
	case "typing":
		return &typingMission{def: def, rng: rng}, nil
	case "cipher":
		return &cipherMission{def: def, rng: rng}, nil
	case "talk":
		return &talkMission{def: def, rng: rng}, nil
	case "bazaar":
		return &bazaarMission{def: def, rng: rng}, nil
	case "mystery":
		return &mysteryMission{def: def, rng: rng}, nil
	case "relic":
		return &relicMission{def: def, rng: rng}, nil
	}
	return nil, fmt.Errorf("unknown mission kind %q", def.Kind)
}

func parseOp(raw json.RawMessage) string {
	var p struct {
		Op string `json:"op"`
	}
	if json.Unmarshal(raw, &p) != nil {
		return ""
	}
	return p.Op
}

func copyInts(m map[string]int) map[string]int {
	out := make(map[string]int, len(m))
	for k, v := range m {
		out[k] = v
	}
	return out
}
