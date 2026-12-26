package main

// Audio upload.

import (
	"errors"
	"io"
	"net/http"
	"os"
	"strings"
	"time"
)

// ---- upload -------------------------------------------------------------------

func (h *studioHub) handleUpload(w http.ResponseWriter, r *http.Request) {
	if !postOnly(w, r) {
		return
	}
	// The server's global 10 s read/write limits are for small JSON; an audio upload gets its own.
	rc := http.NewResponseController(w)
	_ = rc.SetReadDeadline(time.Now().Add(120 * time.Second))
	_ = rc.SetWriteDeadline(time.Now().Add(180 * time.Second))

	me := UsernameFrom(r)
	if !studioUploadLimiter.allow(me) {
		w.Header().Set("Retry-After", "600")
		writeError(w, http.StatusTooManyRequests, "That is a lot of uploads. Try again in a little while.")
		return
	}
	if !studioBin.ready() {
		writeError(w, http.StatusServiceUnavailable, errStudioNoTools.Error())
		return
	}
	mr, err := r.MultipartReader()
	if err != nil {
		writeError(w, http.StatusBadRequest, "Expected a multipart upload.")
		return
	}
	fields := map[string]string{}
	var tmpPath string
	for {
		part, err := mr.NextPart()
		if err == io.EOF {
			break
		}
		if err != nil {
			writeError(w, http.StatusBadRequest, "The upload was cut off.")
			return
		}
		name := part.FormName()
		if name != "file" {
			b, _ := io.ReadAll(io.LimitReader(part, 257))
			if len(b) <= 256 && (name == "room" || name == "kind" || name == "title" || name == "declare") {
				fields[name] = string(b)
			}
			continue
		}
		// Every rule that does not need the bytes is checked BEFORE a byte is written to disk.
		code := strings.ToUpper(strings.TrimSpace(fields["room"]))
		kind := fields["kind"]
		if fields["declare"] != "1" {
			writeError(w, http.StatusBadRequest, "Please confirm you own the rights to this audio.")
			return
		}
		room := h.room(code)
		if !roomCodeRe.MatchString(code) || room == nil || (kind != "take" && kind != "track") || !room.canTransmit(me, kind) {
			writeError(w, http.StatusForbidden, "You can't upload to this studio right now.")
			return
		}
		tmp, err := studioStore.tmpFile()
		if err != nil {
			writeError(w, http.StatusInternalServerError, "Could not store the upload.")
			return
		}
		tmpPath = tmp.Name()
		n, cerr := io.Copy(tmp, io.LimitReader(part, studioMaxUploadBytes+1))
		tmp.Close()
		if cerr != nil || n == 0 || n > studioMaxUploadBytes {
			os.Remove(tmpPath)
			if n > studioMaxUploadBytes {
				writeError(w, http.StatusRequestEntityTooLarge, errStudioTooBig.Error())
			} else {
				writeError(w, http.StatusBadRequest, "The upload was empty or cut off.")
			}
			return
		}
		break
	}
	if tmpPath == "" {
		writeError(w, http.StatusBadRequest, "No audio file in the upload.")
		return
	}
	defer os.Remove(tmpPath)

	code := strings.ToUpper(strings.TrimSpace(fields["room"]))
	kind := fields["kind"]
	title := stripText(fields["title"], 60, false)
	if title == "" {
		if kind == "track" {
			title = "Untitled track"
		} else {
			title = "Take"
		}
	}
	room := h.room(code)
	if room == nil {
		writeError(w, http.StatusNotFound, "That studio has closed.")
		return
	}
	it, err := studioStore.ingest(r.Context(), me, code, kind, title, tmpPath)
	if err != nil {
		status := http.StatusUnprocessableEntity
		switch {
		case errors.Is(err, errStudioQuota):
			status = http.StatusInsufficientStorage
		case errors.Is(err, errStudioNoTools):
			status = http.StatusServiceUnavailable
		case errors.Is(err, errStudioInfected):
			status = http.StatusUnprocessableEntity
		}
		auditFail(r, "studio.upload", code, err)
		writeError(w, status, capitalize(err.Error())+".")
		return
	}
	// The room may have closed, or the person been removed, while we were encoding.
	if !room.canTransmit(me, kind) {
		studioStore.drop(it.ID)
		writeError(w, http.StatusForbidden, "You can't upload to this studio right now.")
		return
	}
	room.landed(it)
	auditOK(r, "studio.upload", it.ID, map[string]any{"room": code, "kind": kind, "bytes": it.Bytes, "dur_ms": it.DurMs}) // metadata only
	writeJSON(w, http.StatusCreated, map[string]any{"id": it.ID, "dur_ms": it.DurMs})
}

func capitalize(s string) string {
	if s == "" {
		return s
	}
	return strings.ToUpper(s[:1]) + s[1:]
}

func auditFail(r *http.Request, action, target string, err error) {
	audit(r, AuditEvent{Action: action, Target: target, Success: false, Detail: map[string]any{"reason": clip(err.Error(), 120)}})
}
