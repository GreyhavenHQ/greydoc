package server

import (
	"net/http"
	"strconv"

	"github.com/greyhavenhq/greydoc/internal/permission"
	"github.com/greyhavenhq/greydoc/internal/store"
)

// treePage is how many documents one /api/tree request returns.
const treePage = 100

// treeFolder is a folder row of the sidebar tree. Level is the viewer's access, so the UI offers only the actions that work.
type treeFolder struct {
	store.FolderSummary
	Level permission.Level `json:"level"`
}

// handleTree lists one node of the sidebar tree: the top of My documents (parent=mine), the top of Shared with me
// (parent=shared) or a folder (parent=<folder id>). Folders come first, on the first page only. Documents follow by title,
// treePage at a time; more tells whether another page exists.
func (s *Server) handleTree(w http.ResponseWriter, r *http.Request) {
	id := identityFrom(r.Context())
	if id == nil {
		writeError(w, http.StatusUnauthorized, "login_required", "sign in to list documents")
		return
	}
	q := r.URL.Query()
	offset, _ := strconv.Atoi(q.Get("offset"))
	offset = max(offset, 0)
	v := s.viewer(id)
	ff := store.FolderFilter{Viewer: v}
	nf := store.ListFilter{Viewer: v, Sort: store.SortTitle, Limit: treePage + 1, Offset: offset}
	// inherited is the level every child folder has at least. Deny means each folder is checked on its own.
	inherited := permission.Deny
	switch parent := q.Get("parent"); parent {
	case "":
		writeError(w, http.StatusBadRequest, "bad_parent", "parent must be mine, shared or a folder id")
		return
	case "mine":
		ff.Scope = store.ScopeMine
		nf.Scope, nf.Folder = store.ScopeMine, store.FolderRoot
		if v.Local {
			nf.Scope = store.ScopeAll
		}
	case "shared":
		ff.Scope = store.ScopeShared
		nf.Scope, nf.Folder = store.ScopeShared, store.FolderRoot
	default:
		_, l, err := s.liveFolder(r.Context(), id, parent, permission.Read)
		if err != nil {
			s.writeFolderError(w, r, err)
			return
		}
		ff.Parent = parent
		nf.Scope, nf.Folder = store.ScopeAll, parent
		if l == permission.Full {
			inherited = l
		}
	}
	folders := []treeFolder{}
	if offset == 0 {
		fs, err := s.store.ListFolders(r.Context(), ff)
		if err != nil {
			internalError(w, err)
			return
		}
		for _, f := range fs {
			l := inherited
			if l == permission.Deny {
				l, err = s.folderLevel(r.Context(), id, &store.Folder{ID: f.ID, ParentID: f.ParentID, OwnerID: f.OwnerID})
				if err != nil {
					internalError(w, err)
					return
				}
			}
			folders = append(folders, treeFolder{FolderSummary: f, Level: l})
		}
	}
	notes, err := s.store.ListNotes(r.Context(), nf)
	if err != nil {
		internalError(w, err)
		return
	}
	more := len(notes) > treePage
	if more {
		notes = notes[:treePage]
	}
	if notes == nil {
		notes = []store.NoteSummary{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"folders": folders, "notes": notes, "more": more})
}
