package store

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"time"
	"unicode/utf8"

	"github.com/greyhavenhq/greydoc/internal/secrets"
)

type SnapshotKind string

const (
	SnapshotManual   SnapshotKind = "manual"
	SnapshotInterval SnapshotKind = "interval"
)

var (
	// ErrSnapshotLimit means the note has its maximum of snapshots and none of them is an interval snapshot to prune.
	ErrSnapshotLimit = errors.New("snapshot limit reached")
	// ErrSnapshotUnchanged means the text is the same as in the latest snapshot.
	ErrSnapshotUnchanged = errors.New("text unchanged since the latest snapshot")
)

type Snapshot struct {
	ID            string       `json:"id"`
	NoteID        string       `json:"-"`
	Name          string       `json:"name"`
	Kind          SnapshotKind `json:"kind"`
	Text          string       `json:"text,omitempty"`
	TextHash      string       `json:"-"`
	Size          int          `json:"size"`
	CreatedBy     string       `json:"created_by,omitempty"`
	CreatedByName string       `json:"created_by_name"`
	CreatedAt     string       `json:"created_at"`
}

// SnapshotSettings are the snapshot columns of a note. Max 0 means the server default.
type SnapshotSettings struct {
	IntervalSeconds int    `json:"interval_seconds"`
	Max             int    `json:"max"`
	NextAt          string `json:"next_at,omitempty"`
}

// HashText is the snapshot text hash, used to skip interval snapshots of unchanged text.
func HashText(text string) string {
	sum := sha256.Sum256([]byte(text))
	return hex.EncodeToString(sum[:])
}

// AddSnapshot stores sn and keeps the note at max snapshots or fewer by deleting the oldest interval snapshots.
// With skipUnchanged it returns ErrSnapshotUnchanged when the latest snapshot has the same text.
// It returns the snapshots it deleted. ev, when set, is stored in the same transaction, and so is one
// "snapshot.prune" event per deleted snapshot.
func (s *Store) AddSnapshot(ctx context.Context, sn *Snapshot, max int, skipUnchanged bool, ev *Event) ([]Snapshot, error) {
	if sn.ID == "" {
		sn.ID = secrets.NewID()
	}
	if sn.CreatedAt == "" {
		sn.CreatedAt = Now()
	}
	sn.TextHash = HashText(sn.Text)
	sn.Size = utf8.RuneCountInString(sn.Text)
	if ev != nil {
		if ev.Data == nil {
			ev.Data = map[string]any{}
		}
		ev.Data["snapshot"] = sn.ID
	}
	var pruned []Snapshot
	err := s.tx(ctx, func(tx *sql.Tx) error {
		pruned = nil
		if err := s.lockNote(ctx, tx, sn.NoteID); err != nil {
			return err
		}
		if skipUnchanged {
			var hash string
			err := tx.QueryRowContext(ctx, s.q(`SELECT text_hash FROM note_snapshot WHERE note_id = ?
				ORDER BY created_at DESC, id DESC LIMIT 1`), sn.NoteID).Scan(&hash)
			if err != nil && !errors.Is(err, sql.ErrNoRows) {
				return err
			}
			if err == nil && hash == sn.TextHash {
				return ErrSnapshotUnchanged
			}
		}
		var count int
		if err := tx.QueryRowContext(ctx, s.q(`SELECT COUNT(*) FROM note_snapshot WHERE note_id = ?`), sn.NoteID).Scan(&count); err != nil {
			return err
		}
		if over := count - max + 1; over > 0 {
			old, err := s.oldestSnapshots(ctx, tx, sn.NoteID, over, true)
			if err != nil {
				return err
			}
			if len(old) < over {
				return ErrSnapshotLimit
			}
			pruned = old
		}
		if err := s.deleteSnapshots(ctx, tx, pruned, ev); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, s.q(`INSERT INTO note_snapshot (id, note_id, name, kind, text, text_hash, created_by,
			created_by_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`),
			sn.ID, sn.NoteID, sn.Name, string(sn.Kind), sn.Text, sn.TextHash, sn.CreatedBy, sn.CreatedByName, sn.CreatedAt); err != nil {
			return err
		}
		return s.insertEvent(ctx, tx, ev)
	})
	return pruned, err
}

// lockNote takes the row lock of the note, so two snapshot writes of one note cannot both pass the count check.
// The no-op UPDATE locks the row on Postgres and takes the write lock on SQLite.
func (s *Store) lockNote(ctx context.Context, tx execer, noteID string) error {
	res, err := tx.ExecContext(ctx, s.q(`UPDATE note SET snapshot_max = snapshot_max WHERE id = ?`), noteID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// oldestSnapshots returns up to n snapshots, oldest first, without text. intervalOnly leaves out manual snapshots.
func (s *Store) oldestSnapshots(ctx context.Context, tx execer, noteID string, n int, intervalOnly bool) ([]Snapshot, error) {
	q := `SELECT ` + snapshotColumns + ` FROM note_snapshot WHERE note_id = ?`
	args := []any{noteID}
	if intervalOnly {
		q += ` AND kind = ?`
		args = append(args, string(SnapshotInterval))
	}
	q += ` ORDER BY created_at, id LIMIT ?`
	args = append(args, n)
	return s.querySnapshots(ctx, tx, q, args...)
}

// deleteSnapshots deletes the given snapshots and records a "snapshot.prune" event for each, with the actor of like.
func (s *Store) deleteSnapshots(ctx context.Context, tx execer, list []Snapshot, like *Event) error {
	for _, old := range list {
		if _, err := tx.ExecContext(ctx, s.q(`DELETE FROM note_snapshot WHERE id = ?`), old.ID); err != nil {
			return err
		}
		ev := &Event{NoteID: old.NoteID, ActorName: "greydoc", Source: SourceSystem, Kind: "snapshot.prune",
			Data: map[string]any{"snapshot": old.ID, "name": old.Name, "kind": string(old.Kind), "at": old.CreatedAt}}
		if like != nil {
			ev.ActorID, ev.ActorName, ev.Source, ev.Client = like.ActorID, like.ActorName, like.Source, like.Client
		}
		if err := s.insertEvent(ctx, tx, ev); err != nil {
			return err
		}
	}
	return nil
}

const snapshotColumns = `id, note_id, name, kind, text_hash, LENGTH(text), created_by, created_by_name, created_at`

func (s *Store) querySnapshots(ctx context.Context, db execer, q string, args ...any) ([]Snapshot, error) {
	rows, err := db.QueryContext(ctx, s.q(q), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Snapshot{}
	for rows.Next() {
		var sn Snapshot
		var kind string
		if err := rows.Scan(&sn.ID, &sn.NoteID, &sn.Name, &kind, &sn.TextHash, &sn.Size, &sn.CreatedBy, &sn.CreatedByName, &sn.CreatedAt); err != nil {
			return nil, err
		}
		sn.Kind = SnapshotKind(kind)
		out = append(out, sn)
	}
	return out, rows.Err()
}

// Snapshots lists the snapshots of a note, newest first, without text.
func (s *Store) Snapshots(ctx context.Context, noteID string) ([]Snapshot, error) {
	return s.querySnapshots(ctx, s.db, `SELECT `+snapshotColumns+` FROM note_snapshot WHERE note_id = ?
		ORDER BY created_at DESC, id DESC`, noteID)
}

// Snapshot returns one snapshot of a note, with its text.
func (s *Store) Snapshot(ctx context.Context, noteID, id string) (*Snapshot, error) {
	var sn Snapshot
	var kind string
	err := s.db.QueryRowContext(ctx, s.q(`SELECT id, note_id, name, kind, text, text_hash, created_by, created_by_name, created_at
		FROM note_snapshot WHERE note_id = ? AND id = ?`), noteID, id).
		Scan(&sn.ID, &sn.NoteID, &sn.Name, &kind, &sn.Text, &sn.TextHash, &sn.CreatedBy, &sn.CreatedByName, &sn.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	sn.Kind = SnapshotKind(kind)
	sn.Size = utf8.RuneCountInString(sn.Text)
	return &sn, nil
}

// RenameSnapshot sets the name of a snapshot of a note.
func (s *Store) RenameSnapshot(ctx context.Context, noteID, id, name string, ev *Event) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, s.q(`UPDATE note_snapshot SET name = ? WHERE note_id = ? AND id = ?`), name, noteID, id)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrNotFound
		}
		return s.insertEvent(ctx, tx, ev)
	})
}

// DeleteSnapshot deletes one snapshot of a note.
func (s *Store) DeleteSnapshot(ctx context.Context, noteID, id string, ev *Event) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, s.q(`DELETE FROM note_snapshot WHERE note_id = ? AND id = ?`), noteID, id)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrNotFound
		}
		return s.insertEvent(ctx, tx, ev)
	})
}

func (s *Store) SnapshotSettings(ctx context.Context, noteID string) (SnapshotSettings, error) {
	var st SnapshotSettings
	err := s.db.QueryRowContext(ctx, s.q(`SELECT snapshot_interval, snapshot_max, COALESCE(next_snapshot_at, '') FROM note WHERE id = ?`), noteID).
		Scan(&st.IntervalSeconds, &st.Max, &st.NextAt)
	if errors.Is(err, sql.ErrNoRows) {
		return st, ErrNotFound
	}
	return st, err
}

// SetSnapshotSettings stores the interval and the maximum, then deletes the oldest snapshots above keep:
// interval snapshots first, then manual ones. A new or changed interval starts counting from now.
// It returns the snapshots it deleted.
func (s *Store) SetSnapshotSettings(ctx context.Context, noteID string, st SnapshotSettings, keep int, ev *Event) ([]Snapshot, error) {
	var pruned []Snapshot
	err := s.tx(ctx, func(tx *sql.Tx) error {
		pruned = nil
		if err := s.lockNote(ctx, tx, noteID); err != nil {
			return err
		}
		var interval int
		if err := tx.QueryRowContext(ctx, s.q(`SELECT snapshot_interval FROM note WHERE id = ?`), noteID).Scan(&interval); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return ErrNotFound
			}
			return err
		}
		if st.IntervalSeconds != interval {
			var next any
			if st.IntervalSeconds > 0 {
				next = FormatTime(time.Now().Add(time.Duration(st.IntervalSeconds) * time.Second))
			}
			if _, err := tx.ExecContext(ctx, s.q(`UPDATE note SET snapshot_interval = ?, next_snapshot_at = ? WHERE id = ?`),
				st.IntervalSeconds, next, noteID); err != nil {
				return err
			}
		}
		if _, err := tx.ExecContext(ctx, s.q(`UPDATE note SET snapshot_max = ? WHERE id = ?`), st.Max, noteID); err != nil {
			return err
		}
		var count int
		if err := tx.QueryRowContext(ctx, s.q(`SELECT COUNT(*) FROM note_snapshot WHERE note_id = ?`), noteID).Scan(&count); err != nil {
			return err
		}
		if over := count - keep; over > 0 {
			old, err := s.oldestSnapshots(ctx, tx, noteID, over, true)
			if err != nil {
				return err
			}
			if len(old) < over {
				manual, err := s.querySnapshots(ctx, tx, `SELECT `+snapshotColumns+` FROM note_snapshot WHERE note_id = ? AND kind = ?
					ORDER BY created_at, id LIMIT ?`, noteID, string(SnapshotManual), over-len(old))
				if err != nil {
					return err
				}
				old = append(old, manual...)
			}
			pruned = old
		}
		if err := s.deleteSnapshots(ctx, tx, pruned, ev); err != nil {
			return err
		}
		return s.insertEvent(ctx, tx, ev)
	})
	return pruned, err
}

// DueSnapshotNotes returns notes outside the trash whose interval snapshot is due at now.
func (s *Store) DueSnapshotNotes(ctx context.Context, now time.Time, limit int) ([]string, error) {
	rows, err := s.db.QueryContext(ctx, s.q(`SELECT id FROM note WHERE snapshot_interval > 0 AND next_snapshot_at IS NOT NULL
		AND next_snapshot_at <= ? AND deleted_at IS NULL ORDER BY next_snapshot_at LIMIT ?`), FormatTime(now), limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

// ClaimSnapshot moves the note's next interval snapshot one interval past now, if it is due.
// It returns false when the snapshot is not due, or another server claimed it first.
func (s *Store) ClaimSnapshot(ctx context.Context, noteID string, now time.Time) (bool, error) {
	var interval int
	var next string
	err := s.db.QueryRowContext(ctx, s.q(`SELECT snapshot_interval, COALESCE(next_snapshot_at, '') FROM note
		WHERE id = ? AND deleted_at IS NULL`), noteID).Scan(&interval, &next)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if interval <= 0 || next == "" || next > FormatTime(now) {
		return false, nil
	}
	res, err := s.db.ExecContext(ctx, s.q(`UPDATE note SET next_snapshot_at = ? WHERE id = ? AND next_snapshot_at = ?`),
		FormatTime(now.Add(time.Duration(interval)*time.Second)), noteID, next)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	return n == 1, nil
}
