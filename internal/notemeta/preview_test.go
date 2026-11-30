package notemeta

import "testing"

func TestPreview(t *testing.T) {
	cases := []struct {
		name, head, want string
		max              int
	}{
		{"plain", "# Title\n\nBody", "# Title\n\nBody", 100},
		{"front matter", "---\ntitle: x\ntags: [a]\n---\n\n# Title\nBody", "# Title\nBody", 100},
		{"whole lines", "one\ntwo\nthree", "one\ntwo", 8},
		{"long first line", "ééééé", "éé", 5},
		{"unclosed front matter", "---\ntitle: x\nmore: y", "", 100},
		{"dashes later", "text\n---\nmore", "text\n---\nmore", 100},
	}
	for _, c := range cases {
		if got := Preview(c.head, c.max); got != c.want {
			t.Errorf("%s: got %q, want %q", c.name, got, c.want)
		}
	}
}
