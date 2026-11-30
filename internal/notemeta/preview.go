package notemeta

import (
	"strings"
	"unicode/utf8"
)

// Preview returns the start of the body, without the front matter, for a page thumbnail.
// It keeps whole lines while they fit in max bytes, and cuts the first line on a rune boundary if it alone is longer.
// A front matter block that does not close in head gives an empty preview, because head holds no body.
func Preview(head string, max int) string {
	lines := strings.Split(head, "\n")
	if ex := ExtractFrontmatter(lines); ex != nil {
		lines = lines[ex.LineOffset:]
	} else if len(lines) > 0 && frontmatterBegin.MatchString(lines[0]) {
		return ""
	}
	for len(lines) > 0 && strings.TrimSpace(lines[0]) == "" {
		lines = lines[1:]
	}
	var b strings.Builder
	for i, l := range lines {
		add := len(l)
		if i > 0 {
			add++
		}
		if b.Len()+add > max {
			if i == 0 {
				cut := max
				for cut > 0 && !utf8.RuneStart(l[cut]) {
					cut--
				}
				b.WriteString(l[:cut])
			}
			break
		}
		if i > 0 {
			b.WriteByte('\n')
		}
		b.WriteString(l)
	}
	return b.String()
}
