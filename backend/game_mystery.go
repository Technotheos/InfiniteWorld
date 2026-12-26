package main

import (
	"time"
)

// ---------------------------------------------------------------------------
// Mystery: a social-deduction crime for 4-6 players.
//
// Every player is a suspect and is dealt a secret role:
//
//	culprit    committed the crime and lies in their testimony
//	detective  may verify one claim of one suspect
//	witness    saw the coat colour of the figure leaving the crime scene
//	trickster  (6+ players) wins if the WRONG person is accused
//	suspect    an honest innocent
//
// The case is generated, not scripted, and checked by the server: every honest
// player's testimony is true, and the culprit's lie about the crime window names
// at least two innocents who each contradict it. solvable() proves that for every
// generated case, so a group that cross-checks the testimony CAN always find the
// culprit by logic. Cameras, tips and a verification add more (and sometimes
// misleading) evidence on top.
//
// Phases (one mission, several sub-phases, each with its own deadline):
//
//	intro > alibi > investigate > interrogate > vote > unmask
// ---------------------------------------------------------------------------

// Package vars (not consts) only so tests can shorten them.
var (
	mysteryIntro  = 10 * time.Second
	mysteryVote   = 25 * time.Second
	mysteryUnmask = 12 * time.Second
)

var mysteryCoats = []string{"Red", "Blue", "Green", "Yellow", "Purple", "Orange", "White", "Teal"}

var mysteryRoleLabel = map[string]string{
	"culprit": "Culprit", "detective": "Detective", "witness": "Witness",
	"trickster": "Trickster", "suspect": "Suspect",
}

type mysteryTheme struct {
	Key     string
	Title   string
	Setting string
	Crime   string
	Rooms   []string // Rooms[0] is the scene of the crime
	Slots   []string // time slots; the crime happens during one of the middle ones
	Jobs    []string
	Lesson  string
}

var mysteryThemeKeys = []string{"museum", "lab", "liner"}

var mysteryThemes = map[string]*mysteryTheme{
	"museum": {
		Key:     "museum",
		Title:   "The Orion Diamond",
		Setting: "The Aurelian Museum, night of the winter gala. The chandeliers dim, the music stops, and a silent alarm lights up in the Vault.",
		Crime:   "The Orion Diamond has vanished from the Vault. The door log shows it was opened once, during the time marked below, and locked again behind the thief.",
		Rooms:   []string{"Vault", "Gallery", "Cafe", "Library", "Garden", "Security Office"},
		Slots:   []string{"9:00 PM", "9:30 PM", "10:00 PM", "10:30 PM"},
		Jobs:    []string{"Curator", "Guard", "Chef", "Archivist", "Florist", "Auditor", "Violinist", "Restorer"},
		Lesson:  "Alibis are testable. A statement about yourself can only be checked against what others say about you, so good investigators cross-validate: they look for claims that independent witnesses contradict, and they weigh two independent statements above one.",
	},
	"lab": {
		Key:     "lab",
		Title:   "The Helix Serum",
		Setting: "Helix Biotech, a late shift. A storm knocks out the lights, and when they return the cold-storage alarm is blinking.",
		Crime:   "A vial of Helix-9 serum is missing from Cold Storage. The badge log shows the door opened once, during the time marked below.",
		Rooms:   []string{"Cold Storage", "Main Lab", "Server Room", "Break Room", "Rooftop", "Reception"},
		Slots:   []string{"11:00 PM", "11:20 PM", "11:40 PM", "12:00 AM"},
		Jobs:    []string{"Chemist", "Janitor", "Intern", "Director", "Technician", "Courier", "Analyst", "Guard"},
		Lesson:  "Logs and testimony answer different questions: a log says when something happened, testimony says who was where. Beware confirmation bias too. The first suspect you pick makes every later clue look like proof, so keep testing the other options.",
	},
	"liner": {
		Key:     "liner",
		Title:   "The Captain's Ledger",
		Setting: "The Starlight Liner, mid-Atlantic. A storm rocks the ship during the captain's dinner and the lamps swing in the dark.",
		Crime:   "The captain's ledger is gone from the Strongroom. The lock log shows it was opened once, during the time marked below.",
		Rooms:   []string{"Strongroom", "Dining Hall", "Engine Room", "Deck", "Bridge", "Cabins"},
		Slots:   []string{"8:00 PM", "8:30 PM", "9:00 PM", "9:30 PM"},
		Jobs:    []string{"Purser", "Cook", "Engineer", "Navigator", "Steward", "Doctor", "Singer", "Deckhand"},
		Lesson:  "A timeline is a tool. Put every claim on one grid of who, where and when, and impossible things stand out: a person in two places, or a crowd in a room that was nearly empty. Keep what you know apart from what you were told.",
	},
}
