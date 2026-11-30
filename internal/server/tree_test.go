package server_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
)

type treeNode struct {
	Folders []struct {
		ID    string `json:"id"`
		Name  string `json:"name"`
		Level string `json:"level"`
		Items int    `json:"items"`
	} `json:"folders"`
	Notes []struct {
		Alias string `json:"alias"`
		Title string `json:"title"`
	} `json:"notes"`
	More bool `json:"more"`
}

func (e *testEnv) tree(c *http.Client, query string) treeNode {
	e.t.Helper()
	code, body := e.do(c, "GET", "/api/tree?"+query, nil)
	if code != 200 {
		e.t.Fatalf("tree %s: %d %s", query, code, body)
	}
	var n treeNode
	if err := json.Unmarshal([]byte(body), &n); err != nil {
		e.t.Fatal(err)
	}
	return n
}

func (n treeNode) names() (folders, notes []string) {
	for _, f := range n.Folders {
		folders = append(folders, f.Name+":"+f.Level)
	}
	for _, d := range n.Notes {
		notes = append(notes, d.Title)
	}
	return folders, notes
}

func TestTreeMineAndShared(t *testing.T) {
	e, idp := newOIDCEnv(t)
	alice := e.login(idp, map[string]any{"sub": "a", "preferred_username": "alice"})
	bob := e.login(idp, map[string]any{"sub": "b", "preferred_username": "bob"})
	project := e.createFolder(alice, "Project", "")
	e.createFolder(alice, "Specs", project)
	beta := e.createNote(alice, "# beta")
	e.createNote(alice, "# Alpha")
	plan := e.createNote(alice, "# Plan")
	if code, b := e.move(alice, []string{plan}, nil, project, false); code != 200 {
		t.Fatalf("move: %d %s", code, b)
	}
	e.createNote(bob, "# Bob's own")

	folders, notes := e.tree(alice, "parent=mine").names()
	if fmt.Sprint(folders) != "[Project:full]" || fmt.Sprint(notes) != "[Alpha beta]" {
		t.Fatalf("alice mine: %v %v", folders, notes)
	}
	folders, notes = e.tree(alice, "parent="+project).names()
	if fmt.Sprint(folders) != "[Specs:full]" || fmt.Sprint(notes) != "[Plan]" {
		t.Fatalf("alice project: %v %v", folders, notes)
	}

	if folders, notes := e.tree(bob, "parent=shared").names(); len(folders)+len(notes) != 0 {
		t.Fatalf("bob shared before: %v %v", folders, notes)
	}
	if code, _ := e.do(bob, "GET", "/api/tree?parent="+project, nil); code != 404 {
		t.Fatalf("bob opens a private folder: %d", code)
	}

	if code, b := e.do(alice, "PUT", "/api/folders/"+project+"/permissions/users/bob", map[string]string{"level": "write"}); code != 200 {
		t.Fatalf("share folder: %d %s", code, b)
	}
	if code, b := e.do(alice, "PUT", "/api/notes/"+beta+"/permissions/users/bob", map[string]string{"level": "read"}); code != 200 {
		t.Fatalf("share note: %d %s", code, b)
	}
	// Plan is inside Project, so it shows under the folder only, not again at the top of Shared with me.
	folders, notes = e.tree(bob, "parent=shared").names()
	if fmt.Sprint(folders) != "[Project:write]" || fmt.Sprint(notes) != "[beta]" {
		t.Fatalf("bob shared: %v %v", folders, notes)
	}
	folders, notes = e.tree(bob, "parent="+project).names()
	if fmt.Sprint(folders) != "[Specs:write]" || fmt.Sprint(notes) != "[Plan]" {
		t.Fatalf("bob project: %v %v", folders, notes)
	}
	if _, notes := e.tree(bob, "parent=mine").names(); fmt.Sprint(notes) != "[Bob's own]" {
		t.Fatalf("bob mine: %v", notes)
	}

	if code, _ := e.do(alice, "GET", "/api/tree", nil); code != 400 {
		t.Fatalf("no parent: %d", code)
	}
	if code, _ := e.do(http.DefaultClient, "GET", "/api/tree?parent=mine", nil); code != 401 {
		t.Fatalf("signed out: %d", code)
	}
}

func TestTreePages(t *testing.T) {
	e := newTestEnv(t)
	c := http.DefaultClient
	folder := e.createFolder(c, "Box", "")
	for i := range 101 {
		e.createNote(c, fmt.Sprintf("# Note %03d", i))
	}
	first := e.tree(c, "parent=mine")
	if len(first.Folders) != 1 || first.Folders[0].ID != folder || len(first.Notes) != 100 || !first.More {
		t.Fatalf("first page: %d folders, %d notes, more %v", len(first.Folders), len(first.Notes), first.More)
	}
	if first.Notes[0].Title != "Note 000" || first.Notes[99].Title != "Note 099" {
		t.Fatalf("order: %s … %s", first.Notes[0].Title, first.Notes[99].Title)
	}
	second := e.tree(c, "parent=mine&offset=100")
	if len(second.Folders) != 0 || len(second.Notes) != 1 || second.Notes[0].Title != "Note 100" || second.More {
		t.Fatalf("second page: %+v", second)
	}
}

func TestListPreview(t *testing.T) {
	e := newTestEnv(t)
	e.createNote(nil, "---\ntags: [a]\n---\n# Preview me\n\nFirst paragraph.\n")
	var out struct {
		Notes []struct {
			Title   string `json:"title"`
			Preview string `json:"preview"`
		} `json:"notes"`
	}
	_, body := e.do(nil, "GET", "/api/notes?scope=all&preview=1", nil)
	if err := json.Unmarshal([]byte(body), &out); err != nil || len(out.Notes) != 1 {
		t.Fatalf("list: %v %s", err, body)
	}
	if got := out.Notes[0].Preview; got != "# Preview me\n\nFirst paragraph.\n" {
		t.Fatalf("preview: %q", got)
	}
	// Without preview=1 the list stays small.
	_, body = e.do(nil, "GET", "/api/notes?scope=all", nil)
	if strings.Contains(body, `"preview"`) {
		t.Fatalf("preview without asking: %s", body)
	}
	if code, b := e.do(nil, "PATCH", "/api/me/prefs", map[string]string{"list_view": "grid"}); code != 200 || !strings.Contains(b, `"list_view":"grid"`) {
		t.Fatalf("list_view pref: %d %s", code, b)
	}
	if code, _ := e.do(nil, "PATCH", "/api/me/prefs", map[string]string{"list_view": "tiles"}); code != 400 {
		t.Fatalf("bad list_view: %d", code)
	}
	if code, b := e.do(nil, "PATCH", "/api/me/prefs", map[string]string{"doc_tree": "on", "grid_view": "off"}); code != 200 ||
		!strings.Contains(b, `"doc_tree":"on"`) || !strings.Contains(b, `"grid_view":"off"`) {
		t.Fatalf("doc_tree and grid_view prefs: %d %s", code, b)
	}
	if code, _ := e.do(nil, "PATCH", "/api/me/prefs", map[string]string{"doc_tree": "yes"}); code != 400 {
		t.Fatalf("bad doc_tree: %d", code)
	}
}
