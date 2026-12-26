"""Browser audits: tick boxes line up with their words, and the fields of one form are equally tall."""

FAULTS = """() => {
  const seen = element => { const box = element.getBoundingClientRect(); return box.width > 4 && box.height > 4 && getComputedStyle(element).visibility !== 'hidden' }
  const middle = box => box.top + box.height / 2
  const faults = []
  for (const tick of document.querySelectorAll('label input[type=checkbox], label input[type=radio]')) {
    if (!seen(tick)) continue
    const box = tick.getBoundingClientRect(), texts = document.createTreeWalker(tick.closest('label'), NodeFilter.SHOW_TEXT), lines = []
    while (texts.nextNode()) { const words = document.createRange(); words.selectNodeContents(texts.currentNode); lines.push(...words.getClientRects()) }
    const line = lines.find(part => part.width > 4 && part.left >= box.right)
    if (line && Math.abs(middle(box) - middle(line)) > 2.5) faults.push(`tick box ${Math.round(middle(box) - middle(line))}px off: ${tick.closest('label').innerText}`)
  }
  for (const form of document.querySelectorAll('form')) {
    const heights = new Set([...form.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not(.auth-code), select')].filter(seen).map(field => Math.round(field.getBoundingClientRect().height)))
    if (heights.size > 1) faults.push(`fields ${[...heights].join(' and ')}px tall in: ${form.innerText.slice(0, 60)}`)
  }
  return faults
}"""

def form_faults(page):
    return page.evaluate(FAULTS)
