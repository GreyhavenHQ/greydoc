package store

import (
	"errors"
	"testing"
	"time"
)

func addSnap(t *testing.T, st *Store, noteID string, kind SnapshotKind, text string, max int, skip bool) ([]Snapshot, error) {
	t.Helper()
	return st.AddSnapshot(ctx, &Snapshot{NoteID: noteID, Kind: kind, Text: text, Name: string(kind) + ":" + text}, max, skip,
		&Event{NoteID: noteID, Kind: "snapshot.create"})
}

func TestSnapshotPruneKeepsManual(t *testing.T) {
	eachDialect(t, func(t *testing.T, st *Store) {
		n, _ := st.CreateNote(ctx, NewNote{Alias: "snaps"})
		for i, s := range []struct {
			kind SnapshotKind
			text string
		}{{SnapshotManual, "m1"}, {SnapshotInterval, "i1"}, {SnapshotInterval, "i2"}} {
			if _, err := st.AddSnapshot(ctx, &Snapshot{NoteID: n.ID, Kind: s.kind, Text: s.text,
				CreatedAt: FormatTime(time.Now().Add(time.Duration(i-10) * time.Minute))}, 3, false, nil); err != nil {
				t.Fatal(err)
			}
		}
		pruned, err := addSnap(t, st, n.ID, SnapshotManual, "m2", 3, false)
		if err != nil || len(pruned) != 1 || pruned[0].Text != "" || pruned[0].Kind != SnapshotInterval {
			t.Fatalf("pruned %+v %v", pruned, err)
		}
		list, _ := st.Snapshots(ctx, n.ID)
		if len(list) != 3 || list[0].Name != "manual:m2" {
			t.Fatalf("list %+v", list)
		}
		got, err := st.Snapshot(ctx, n.ID, list[0].ID)
		if err != nil || got.Text != "m2" || got.Size != 2 {
			t.Fatalf("snapshot %+v %v", got, err)
		}
		// Max 2 with one interval snapshot left: prune it, then the oldest manual one.
		pruned, err = st.SetSnapshotSettings(ctx, n.ID, SnapshotSettings{Max: 1}, 1, nil)
		if err != nil || len(pruned) != 2 || pruned[0].Kind != SnapshotInterval || pruned[1].Kind != SnapshotManual {
			t.Fatalf("settings prune %+v %v", pruned, err)
		}
		if _, err := addSnap(t, st, n.ID, SnapshotInterval, "i3", 1, false); !errors.Is(err, ErrSnapshotLimit) {
			t.Fatalf("limit: %v", err)
		}
		if _, err := addSnap(t, st, n.ID, SnapshotManual, "m3", 1, false); !errors.Is(err, ErrSnapshotLimit) {
			t.Fatalf("manual limit: %v", err)
		}
		evs, _ := st.Events(ctx, n.ID, 50)
		prunes := 0
		for _, ev := range evs {
			if ev.Kind == "snapshot.prune" {
				prunes++
			}
		}
		if prunes != 3 {
			t.Fatalf("prune events %d", prunes)
		}
	})
}

func TestSnapshotSkipsUnchangedText(t *testing.T) {
	eachDialect(t, func(t *testing.T, st *Store) {
		n, _ := st.CreateNote(ctx, NewNote{Alias: "same"})
		if _, err := addSnap(t, st, n.ID, SnapshotInterval, "a", 10, true); err != nil {
			t.Fatal(err)
		}
		if _, err := addSnap(t, st, n.ID, SnapshotInterval, "a", 10, true); !errors.Is(err, ErrSnapshotUnchanged) {
			t.Fatalf("unchanged: %v", err)
		}
		// A manual snapshot is always taken.
		if _, err := addSnap(t, st, n.ID, SnapshotManual, "a", 10, false); err != nil {
			t.Fatal(err)
		}
		if _, err := addSnap(t, st, n.ID, SnapshotInterval, "b", 10, true); err != nil {
			t.Fatal(err)
		}
		if list, _ := st.Snapshots(ctx, n.ID); len(list) != 3 {
			t.Fatalf("list %+v", list)
		}
	})
}

func TestSnapshotScheduleClaim(t *testing.T) {
	eachDialect(t, func(t *testing.T, st *Store) {
		n, _ := st.CreateNote(ctx, NewNote{Alias: "sched"})
		if _, err := st.SetSnapshotSettings(ctx, n.ID, SnapshotSettings{IntervalSeconds: 600, Max: 5}, 5, nil); err != nil {
			t.Fatal(err)
		}
		cur, _ := st.SnapshotSettings(ctx, n.ID)
		next := ParseTime(cur.NextAt)
		if cur.IntervalSeconds != 600 || cur.Max != 5 || time.Until(next) < 9*time.Minute {
			t.Fatalf("settings %+v", cur)
		}
		if ids, _ := st.DueSnapshotNotes(ctx, time.Now(), 10); len(ids) != 0 {
			t.Fatalf("due early: %v", ids)
		}
		later := next.Add(time.Second)
		if ids, _ := st.DueSnapshotNotes(ctx, later, 10); len(ids) != 1 {
			t.Fatalf("not due: %v", ids)
		}
		if ok, err := st.ClaimSnapshot(ctx, n.ID, later); !ok || err != nil {
			t.Fatalf("claim %v %v", ok, err)
		}
		if ok, _ := st.ClaimSnapshot(ctx, n.ID, later); ok {
			t.Fatal("claimed twice")
		}
		// The same interval does not restart the schedule.
		_, _ = st.SetSnapshotSettings(ctx, n.ID, SnapshotSettings{IntervalSeconds: 600, Max: 5}, 5, nil)
		if again, _ := st.SnapshotSettings(ctx, n.ID); ParseTime(again.NextAt).Sub(later) != 10*time.Minute {
			t.Fatalf("next moved: %+v", again)
		}
		_ = st.TrashNote(ctx, n.ID, "", nil)
		if ids, _ := st.DueSnapshotNotes(ctx, later.Add(time.Hour), 10); len(ids) != 0 {
			t.Fatalf("trashed note due: %v", ids)
		}
		_ = st.RestoreNote(ctx, n.ID, nil)
		_, _ = st.SetSnapshotSettings(ctx, n.ID, SnapshotSettings{Max: 5}, 5, nil)
		if off, _ := st.SnapshotSettings(ctx, n.ID); off.NextAt != "" || off.IntervalSeconds != 0 {
			t.Fatalf("off %+v", off)
		}
	})
}
