/** A readable heading for a work created from a full intent; the goal itself is never changed. */
export function compactGoalTitle(goal: string): string {
  const content = goal.trim()
  const chars = Array.from(content)
  if (chars.length <= 64) return content
  const first = content.split(/[。！？\r\n]/u)[0]?.trim() || ''
  const heading = Array.from(first).length >= 8 ? first : content
  const headingChars = Array.from(heading)
  return headingChars.length <= 64 ? heading : headingChars.slice(0, 63).join('').trimEnd() + '…'
}

/** Keep manually named Work intact; compact legacy titles copied from their goal only in the view. */
export function workDisplayHeading(title: string, goal: string): { title: string; goal: string } {
  const raw = title.trim()
  const fullGoal = goal.trim()
  const shown = Array.from(raw).length > 64 && fullGoal.startsWith(raw) ? compactGoalTitle(fullGoal) : title
  return { title: shown, goal: fullGoal === shown.trim() ? '' : goal }
}
