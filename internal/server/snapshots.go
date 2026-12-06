package server

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/greyhavenhq/greydoc/internal/collab"
	"github.com/greyhavenhq/greydoc/internal/history"
	"github.com/greyhavenhq/greydoc/internal/permission"
	"github.com/greyhavenhq/greydoc/internal/store"
)

const (
	// MinSnapshotInterval and MaxSnapshotInterval bound the interval of a note's snapshot schedule.
	MinSnapshotInterval = 5 * 60
	MaxSnapshotInterval = 365 * 24 * 60 * 60
	maxSnapshotName     = 200
	// snapshotBatch caps the interval snapshots one tick takes, so a backlog cannot stall the loop.
	snapshotBatch = 100
)

type snapshotSettingsView struct {
	IntervalSeconds int    `json:"interval_seconds"`
	Max             int    `json:"max"`
	MaxLimit        int    `json:"max_limit"`
	NextAt          string `json:"next_at,omitempty"`
}

// snapshotLimit is the server's default and highest snapshot maximum.
func (s *Server) snapshotLimit() int { return max(s.cfg.SnapshotMax, 1) }

// snapshotMax is the effective maximum of a note: its own value, or the server default when unset or too high.
func (s *Server) snapshotMax(st store.SnapshotSettings) int {
	if st.Max <= 0 || st.Max > s.snapshotLimit() {
		return s.snapshotLimit()
	}
	return st.Max
}

func (s *Server) settingsView(st store.SnapshotSettings) snapshotSettingsView {
	return snapshotSettingsView{IntervalSeconds: st.IntervalSeconds, Max: s.snapshotMax(st), MaxLimit: s.snapshotLimit(), NextAt: st.NextAt}
}

func cleanSnapshotName(name string) (string, bool) {
	name = strings.TrimSpace(name)
	return name, utf8.RuneCountInString(name) <= maxSnapshotName
}

func (s *Server) handleListSnapshots(w http.ResponseWriter, r *http.Request) {
	n, _, ok := s.noteFor(w, r, permission.Read)
	if !ok {
		return
	}
	list, err := s.store.Snapshots(r.Context(), n.ID)
	if err != nil {
		internalError(w, err)
		return
	}
	st, err := s.store.SnapshotSettings(r.Context(), n.ID)
	if err != nil {
		internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"snapshots": list, "settings": s.settingsView(st)})
}

func (s *Server) handleCreateSnapshot(w http.ResponseWriter, r *http.Request) {
	n, _, ok := s.noteFor(w, r, permission.Write)
	if !ok {
		return
	}
	var req struct {
		Name string `json:"name"`
	}
	if r.ContentLength != 0 && !readJSON(w, r, &req) {
		return
	}
	name, ok := cleanSnapshotName(req.Name)
	if !ok {
		writeError(w, http.StatusBadRequest, "bad_request", "the name is longer than 200 characters")
		return
	}
	s.hub.Flush(n.ID)
	text, err := s.hub.Text(r.Context(), n.ID)
	if err != nil {
		internalError(w, err)
		return
	}
	st, err := s.store.SnapshotSettings(r.Context(), n.ID)
	if err != nil {
		internalError(w, err)
		return
	}
	id := identityFrom(r.Context())
	sn := &store.Snapshot{NoteID: n.ID, Name: name, Kind: store.SnapshotManual, Text: text,
		CreatedBy: id.UserID(), CreatedByName: id.displayName()}
	ev := id.event(n.ID, "snapshot.create", map[string]any{"name": name, "kind": string(sn.Kind)})
	pruned, err := s.store.AddSnapshot(r.Context(), sn, s.snapshotMax(st), false, ev)
	if errors.Is(err, store.ErrSnapshotLimit) {
		writeError(w, http.StatusConflict, "snapshot_limit", "This document has the maximum number of snapshots. Delete a snapshot first.")
		return
	}
	if err != nil {
		internalError(w, err)
		return
	}
	s.hub.Broadcast(n.ID, map[string]any{"type": "timeline"})
	sn.Text = ""
	writeJSON(w, http.StatusCreated, map[string]any{"snapshot": sn, "pruned": len(pruned)})
}

func (s *Server) snapshotFor(w http.ResponseWriter, r *http.Request, n *store.Note) (*store.Snapshot, bool) {
	sn, err := s.store.Snapshot(r.Context(), n.ID, r.PathValue("id"))
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "not_found", "no such snapshot")
		return nil, false
	}
	if err != nil {
		internalError(w, err)
		return nil, false
	}
	return sn, true
}

func (s *Server) handleGetSnapshot(w http.ResponseWriter, r *http.Request) {
	n, _, ok := s.noteFor(w, r, permission.Read)
	if !ok {
		return
	}
	if sn, ok := s.snapshotFor(w, r, n); ok {
		writeJSON(w, http.StatusOK, sn)
	}
}

func (s *Server) handleRenameSnapshot(w http.ResponseWriter, r *http.Request) {
	n, _, ok := s.noteFor(w, r, permission.Write)
	if !ok {
		return
	}
	var req struct {
		Name string `json:"name"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	name, ok := cleanSnapshotName(req.Name)
	if !ok {
		writeError(w, http.StatusBadRequest, "bad_request", "the name is longer than 200 characters")
		return
	}
	snapID := r.PathValue("id")
	id := identityFrom(r.Context())
	err := s.store.RenameSnapshot(r.Context(), n.ID, snapID, name, id.event(n.ID, "snapshot.rename", map[string]any{"snapshot": snapID, "name": name}))
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "not_found", "no such snapshot")
		return
	}
	if err != nil {
		internalError(w, err)
		return
	}
	s.hub.Broadcast(n.ID, map[string]any{"type": "timeline"})
	writeJSON(w, http.StatusOK, map[string]any{"id": snapID, "name": name})
}

func (s *Server) handleDeleteSnapshot(w http.ResponseWriter, r *http.Request) {
	n, _, ok := s.noteFor(w, r, permission.Write)
	if !ok {
		return
	}
	sn, ok := s.snapshotFor(w, r, n)
	if !ok {
		return
	}
	id := identityFrom(r.Context())
	ev := id.event(n.ID, "snapshot.delete", map[string]any{"snapshot": sn.ID, "name": sn.Name, "kind": string(sn.Kind), "at": sn.CreatedAt})
	if err := s.store.DeleteSnapshot(r.Context(), n.ID, sn.ID, ev); err != nil && !errors.Is(err, store.ErrNotFound) {
		internalError(w, err)
		return
	}
	s.hub.Broadcast(n.ID, map[string]any{"type": "timeline"})
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleRestoreSnapshot(w http.ResponseWriter, r *http.Request) {
	n, _, ok := s.noteFor(w, r, permission.Write)
	if !ok {
		return
	}
	sn, ok := s.snapshotFor(w, r, n)
	if !ok {
		return
	}
	id := identityFrom(r.Context())
	if _, err := s.hub.Edit(r.Context(), n.ID, collab.Author{UserID: id.UserID(), Name: id.displayName(), Source: string(store.SourceRestore)},
		func(collab.EditView) (string, error) { return sn.Text, nil }); err != nil {
		internalError(w, err)
		return
	}
	_ = s.store.AddEvent(r.Context(), id.event(n.ID, "snapshot.restore", map[string]any{"snapshot": sn.ID, "name": sn.Name, "at": sn.CreatedAt}))
	s.hub.Broadcast(n.ID, map[string]any{"type": "timeline"})
	writeJSON(w, http.StatusOK, map[string]any{"restored": sn.ID, "at": time.Now().UTC()})
}

// handleSnapshotDiff compares a snapshot with the current text, another snapshot or a revision.
// The diff goes from the snapshot (base) to the other text.
func (s *Server) handleSnapshotDiff(w http.ResponseWriter, r *http.Request) {
	n, _, ok := s.noteFor(w, r, permission.Read)
	if !ok {
		return
	}
	sn, ok := s.snapshotFor(w, r, n)
	if !ok {
		return
	}
	against := r.URL.Query().Get("against")
	var other string
	switch {
	case against == "" || against == "current":
		against = "current"
		s.hub.Flush(n.ID)
		text, err := s.hub.Text(r.Context(), n.ID)
		if err != nil {
			internalError(w, err)
			return
		}
		other = text
	case strings.HasPrefix(against, "snapshot:"):
		o, err := s.store.Snapshot(r.Context(), n.ID, strings.TrimPrefix(against, "snapshot:"))
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "not_found", "no such snapshot")
			return
		}
		if err != nil {
			internalError(w, err)
			return
		}
		other = o.Text
	case strings.HasPrefix(against, "revision:"):
		revID, err := strconv.ParseInt(strings.TrimPrefix(against, "revision:"), 10, 64)
		if err != nil {
			writeError(w, http.StatusBadRequest, "bad_request", "invalid revision id")
			return
		}
		rev, err := s.store.Revision(r.Context(), n.ID, revID)
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "not_found", "no such revision")
			return
		}
		if err != nil {
			internalError(w, err)
			return
		}
		other = rev.Text
	default:
		writeError(w, http.StatusBadRequest, "bad_request", "against must be current, snapshot:<id> or revision:<id>")
		return
	}
	patch, added, removed := history.UnifiedDiff(sn.Text, other)
	writeJSON(w, http.StatusOK, map[string]any{"against": against, "base": sn.Text, "other": other,
		"patch": patch, "added": added, "removed": removed})
}

func (s *Server) handleSnapshotSettings(w http.ResponseWriter, r *http.Request) {
	n, _, ok := s.noteFor(w, r, permission.Write)
	if !ok {
		return
	}
	var req struct {
		IntervalSeconds int `json:"interval_seconds"`
		Max             int `json:"max"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.IntervalSeconds != 0 && (req.IntervalSeconds < MinSnapshotInterval || req.IntervalSeconds > MaxSnapshotInterval) {
		writeError(w, http.StatusBadRequest, "bad_request", "the interval must be 0 (off), or between 5 minutes and 365 days")
		return
	}
	if req.Max < 1 || req.Max > s.snapshotLimit() {
		writeError(w, http.StatusBadRequest, "bad_request", "the maximum must be between 1 and "+strconv.Itoa(s.snapshotLimit()))
		return
	}
	st := store.SnapshotSettings{IntervalSeconds: req.IntervalSeconds, Max: req.Max}
	id := identityFrom(r.Context())
	ev := id.event(n.ID, "snapshot.settings", map[string]any{"interval_seconds": req.IntervalSeconds, "max": req.Max})
	pruned, err := s.store.SetSnapshotSettings(r.Context(), n.ID, st, req.Max, ev)
	if err != nil {
		internalError(w, err)
		return
	}
	saved, err := s.store.SnapshotSettings(r.Context(), n.ID)
	if err != nil {
		internalError(w, err)
		return
	}
	s.hub.Broadcast(n.ID, map[string]any{"type": "timeline"})
	writeJSON(w, http.StatusOK, map[string]any{"settings": s.settingsView(saved), "pruned": len(pruned)})
}

// TakeDueSnapshots takes the interval snapshots that are due at now. A note whose text did not change
// since its latest snapshot is skipped. The claim lets only one server take each snapshot.
func (s *Server) TakeDueSnapshots(ctx context.Context, now time.Time) error {
	ids, err := s.store.DueSnapshotNotes(ctx, now, snapshotBatch)
	if err != nil {
		return err
	}
	for _, noteID := range ids {
		claimed, err := s.store.ClaimSnapshot(ctx, noteID, now)
		if err != nil {
			return err
		}
		if !claimed {
			continue
		}
		if err := s.takeIntervalSnapshot(ctx, noteID); err != nil {
			slog.Error("interval snapshot failed", "note", noteID, "error", err)
		}
	}
	return nil
}

func (s *Server) takeIntervalSnapshot(ctx context.Context, noteID string) error {
	s.hub.Flush(noteID)
	text, err := s.hub.Text(ctx, noteID)
	if err != nil {
		return err
	}
	st, err := s.store.SnapshotSettings(ctx, noteID)
	if err != nil {
		return err
	}
	sn := &store.Snapshot{NoteID: noteID, Kind: store.SnapshotInterval, Text: text, CreatedByName: "greydoc"}
	ev := &store.Event{NoteID: noteID, ActorName: "greydoc", Source: store.SourceSystem, Kind: "snapshot.create",
		Data: map[string]any{"kind": string(sn.Kind)}}
	_, err = s.store.AddSnapshot(ctx, sn, s.snapshotMax(st), true, ev)
	switch {
	case errors.Is(err, store.ErrSnapshotUnchanged):
		return nil
	case errors.Is(err, store.ErrSnapshotLimit):
		slog.Warn("interval snapshot skipped: every snapshot of the note is manual and the note has its maximum", "note", noteID)
		return nil
	case err != nil:
		return err
	}
	s.hub.Broadcast(noteID, map[string]any{"type": "timeline"})
	return nil
}

func (s *Server) snapshotLoop() {
	defer s.workers.Done()
	t := time.NewTicker(30 * time.Second)
	defer t.Stop()
	for {
		select {
		case <-s.stop:
			return
		case <-t.C:
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
			if err := s.TakeDueSnapshots(ctx, time.Now()); err != nil {
				slog.Error("interval snapshots failed", "error", err)
			}
			cancel()
		}
	}
}
