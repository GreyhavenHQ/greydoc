package server_test

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/greyhavenhq/greydoc/internal/config"
)

type snapshotList struct {
	Snapshots []struct {
		ID   string `json:"id"`
		Name string `json:"name"`
		Kind string `json:"kind"`
		Text string `json:"text"`
	} `json:"snapshots"`
	Settings struct {
		IntervalSeconds int `json:"interval_seconds"`
		Max             int `json:"max"`
		MaxLimit        int `json:"max_limit"`
	} `json:"settings"`
}

func (e *testEnv) snapshots(alias string) snapshotList {
	e.t.Helper()
	code, body := e.do(nil, "GET", "/api/notes/"+alias+"/snapshots", nil)
	if code != 200 {
		e.t.Fatalf("snapshots %d %s", code, body)
	}
	var l snapshotList
	_ = json.Unmarshal([]byte(body), &l)
	return l
}

func TestSnapshotCreateDiffRestore(t *testing.T) {
	e := newTestEnv(t, func(c *config.Config) { c.SnapshotMax = 3 })
	alias := e.createNote(nil, "# v1\n")
	n, _ := e.srv.Store().NoteByAlias(context.Background(), alias)
	d := newYgoClient(t, e, alias)
	waitFor(t, "seed", func() bool { return ytext(d) == "# v1\n" })

	code, body := e.do(nil, "POST", "/api/notes/"+alias+"/snapshots", map[string]string{"name": "  first  "})
	if code != 201 || strings.Contains(body, `"text"`) {
		t.Fatalf("create %d %s", code, body)
	}
	if code, body := e.do(nil, "POST", "/api/notes/"+alias+"/snapshots", map[string]string{"name": strings.Repeat("x", 201)}); code != 400 {
		t.Fatalf("long name %d %s", code, body)
	}
	l := e.snapshots(alias)
	if len(l.Snapshots) != 1 || l.Snapshots[0].Name != "first" || l.Snapshots[0].Kind != "manual" || l.Settings.Max != 3 || l.Settings.MaxLimit != 3 {
		t.Fatalf("list %+v", l)
	}
	snap := l.Snapshots[0].ID

	// The snapshot includes edits that only the live room has.
	yinsert(d, 5, "more\n")
	waitFor(t, "live", func() bool { txt, _ := e.srv.LiveText(n.ID); return txt == "# v1\nmore\n" })
	code, body = e.do(nil, "GET", "/api/notes/"+alias+"/snapshots/"+snap+"/diff", nil)
	var diff struct {
		Against, Base, Other, Patch string
		Added, Removed              int
	}
	_ = json.Unmarshal([]byte(body), &diff)
	if code != 200 || diff.Against != "current" || diff.Base != "# v1\n" || diff.Other != "# v1\nmore\n" ||
		!strings.Contains(diff.Patch, "+more") || diff.Added != 1 || diff.Removed != 0 {
		t.Fatalf("diff %d %s", code, body)
	}
	code, body = e.do(nil, "POST", "/api/notes/"+alias+"/snapshots", nil)
	if code != 201 {
		t.Fatalf("second %d %s", code, body)
	}
	second := e.snapshots(alias).Snapshots[0].ID
	code, body = e.do(nil, "GET", "/api/notes/"+alias+"/snapshots/"+snap+"/diff?against=snapshot:"+second, nil)
	if code != 200 || !strings.Contains(body, "+more") {
		t.Fatalf("snapshot diff %d %s", code, body)
	}
	if code, _ := e.do(nil, "GET", "/api/notes/"+alias+"/snapshots/"+snap+"/diff?against=bogus", nil); code != 400 {
		t.Fatalf("bad against %d", code)
	}

	code, body = e.do(nil, "POST", "/api/notes/"+alias+"/snapshots/"+snap+"/restore", nil)
	if code != 200 {
		t.Fatalf("restore %d %s", code, body)
	}
	waitFor(t, "client sees restore", func() bool { return ytext(d) == "# v1\n" })

	if code, _ := e.do(nil, "PATCH", "/api/notes/"+alias+"/snapshots/"+snap, map[string]string{"name": "renamed"}); code != 200 {
		t.Fatalf("rename %d", code)
	}
	tl := e.timeline(alias)
	kinds := map[string]int{}
	for _, en := range tl.Entries {
		kinds[en.Kind]++
		if en.Event != nil && en.Event.Kind == "snapshot.create" {
			t.Fatal("create event duplicates the snapshot entry")
		}
	}
	if kinds["snapshot"] != 2 {
		t.Fatalf("timeline %v", kinds)
	}
	if code, _ := e.do(nil, "DELETE", "/api/notes/"+alias+"/snapshots/"+snap, nil); code != 204 {
		t.Fatalf("delete %d", code)
	}
	if code, _ := e.do(nil, "GET", "/api/notes/"+alias+"/snapshots/"+snap, nil); code != 404 {
		t.Fatalf("deleted snapshot %d", code)
	}
}

func TestSnapshotSettingsAndLimit(t *testing.T) {
	e := newTestEnv(t, func(c *config.Config) { c.SnapshotMax = 5 })
	alias := e.createNote(nil, "text")
	for _, bad := range []map[string]int{{"interval_seconds": 60, "max": 2}, {"interval_seconds": 0, "max": 6}, {"interval_seconds": 0, "max": 0}} {
		if code, body := e.do(nil, "PUT", "/api/notes/"+alias+"/snapshot-settings", bad); code != 400 {
			t.Fatalf("%v: %d %s", bad, code, body)
		}
	}
	for range 3 {
		if code, body := e.do(nil, "POST", "/api/notes/"+alias+"/snapshots", nil); code != 201 {
			t.Fatalf("create %d %s", code, body)
		}
	}
	code, body := e.do(nil, "PUT", "/api/notes/"+alias+"/snapshot-settings", map[string]int{"interval_seconds": 3600, "max": 2})
	if code != 200 || !strings.Contains(body, `"pruned":1`) || !strings.Contains(body, `"interval_seconds":3600`) {
		t.Fatalf("settings %d %s", code, body)
	}
	code, body = e.do(nil, "POST", "/api/notes/"+alias+"/snapshots", nil)
	if code != 409 || !strings.Contains(body, "snapshot_limit") {
		t.Fatalf("limit %d %s", code, body)
	}
}

func TestIntervalSnapshotsSkipUnchanged(t *testing.T) {
	e := newTestEnv(t)
	alias := e.createNote(nil, "one")
	n, _ := e.srv.Store().NoteByAlias(context.Background(), alias)
	if code, body := e.do(nil, "PUT", "/api/notes/"+alias+"/snapshot-settings", map[string]int{"interval_seconds": 300, "max": 10}); code != 200 {
		t.Fatalf("settings %d %s", code, body)
	}
	ctx := context.Background()
	at := time.Now().Add(6 * time.Minute)
	if err := e.srv.TakeDueSnapshots(ctx, at); err != nil {
		t.Fatal(err)
	}
	l := e.snapshots(alias)
	if len(l.Snapshots) != 1 || l.Snapshots[0].Kind != "interval" {
		t.Fatalf("first %+v", l)
	}
	// Due again, same text: skipped.
	at = at.Add(6 * time.Minute)
	if err := e.srv.TakeDueSnapshots(ctx, at); err != nil {
		t.Fatal(err)
	}
	if l := e.snapshots(alias); len(l.Snapshots) != 1 {
		t.Fatalf("unchanged text made a snapshot: %+v", l)
	}
	d := newYgoClient(t, e, alias)
	waitFor(t, "seed", func() bool { return ytext(d) == "one" })
	yinsert(d, 3, " two")
	waitFor(t, "live", func() bool { txt, _ := e.srv.LiveText(n.ID); return txt == "one two" })
	at = at.Add(6 * time.Minute)
	if err := e.srv.TakeDueSnapshots(ctx, at); err != nil {
		t.Fatal(err)
	}
	if l := e.snapshots(alias); len(l.Snapshots) != 2 {
		t.Fatalf("changed text made no snapshot: %+v", l)
	}
}

func TestSnapshotsNeedWriteAccess(t *testing.T) {
	e, idp := newOIDCEnv(t)
	owner := e.login(idp, map[string]any{"sub": "o", "preferred_username": "owner"})
	alias := e.createNote(owner, "secret plan")
	code, body := e.do(owner, "POST", "/api/notes/"+alias+"/share-links", map[string]string{"label": "r"})
	if code != 201 {
		t.Fatalf("%d %s", code, body)
	}
	var created struct {
		Link struct{ Token string } `json:"link"`
	}
	_ = json.Unmarshal([]byte(body), &created)
	if code, _ := e.do(owner, "POST", "/api/notes/"+alias+"/snapshots", nil); code != 201 {
		t.Fatal("owner create")
	}
	share := "?share=" + created.Link.Token
	if code, _ := e.do(nil, "GET", "/api/notes/"+alias+"/snapshots"+share, nil); code != 200 {
		t.Fatalf("reader list %d", code)
	}
	if code, _ := e.do(nil, "POST", "/api/notes/"+alias+"/snapshots"+share, nil); code != 403 {
		t.Fatalf("reader create %d", code)
	}
	if code, _ := e.do(nil, "PUT", "/api/notes/"+alias+"/snapshot-settings"+share, map[string]int{"max": 2}); code != 403 {
		t.Fatalf("reader settings %d", code)
	}
}
