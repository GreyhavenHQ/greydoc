import { TextRun } from 'docx'
import { latexToMath, Math as WordMath } from 'docx/math'

export const monoFont = 'Consolas'

// texOf returns the TeX source of a rendered formula.
export function texOf(katex: Element): string {
  return katex.getAttribute('data-tex') ?? katex.querySelector('annotation[encoding="application/x-tex"]')?.textContent?.trim() ?? ''
}

// formula writes TeX as a Word equation. A command that the converter does not know gives the TeX source as text.
export function formula(tex: string): WordMath | TextRun {
  try {
    return new WordMath({ children: latexToMath(tex) })
  } catch {
    return new TextRun({ text: tex, font: monoFont })
  }
}
