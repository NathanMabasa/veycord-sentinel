export type Point = { x: number; y: number }

/**
 * Monotone cubic (Fritsch-Carlson) path through the points. Unlike a plain Catmull-Rom curve it never overshoots,
 * so a smooth event line cannot dip below zero or invent a peak that the data does not have.
 */
export function monotonePath(points: Point[]): string {
  if (points.length === 0) return ''
  if (points.length === 1) return `M${points[0].x},${points[0].y}`
  const n = points.length
  const dx: number[] = []
  const slope: number[] = []
  for (let i = 0; i < n - 1; i++) {
    dx.push(points[i + 1].x - points[i].x)
    slope.push((points[i + 1].y - points[i].y) / (dx[i] || 1))
  }
  const tangent: number[] = [slope[0]]
  for (let i = 1; i < n - 1; i++) tangent.push(slope[i - 1] * slope[i] <= 0 ? 0 : (slope[i - 1] + slope[i]) / 2)
  tangent.push(slope[n - 2])
  for (let i = 0; i < n - 1; i++) {
    if (slope[i] === 0) { tangent[i] = 0; tangent[i + 1] = 0; continue }
    const a = tangent[i] / slope[i]
    const b = tangent[i + 1] / slope[i]
    const length = a * a + b * b
    if (length > 9) {
      const scale = 3 / Math.sqrt(length)
      tangent[i] = scale * a * slope[i]
      tangent[i + 1] = scale * b * slope[i]
    }
  }
  const round = (value: number) => Math.round(value * 100) / 100
  let path = `M${round(points[0].x)},${round(points[0].y)}`
  for (let i = 0; i < n - 1; i++) {
    const third = dx[i] / 3
    path += `C${round(points[i].x + third)},${round(points[i].y + tangent[i] * third)} ${round(points[i + 1].x - third)},${round(points[i + 1].y - tangent[i + 1] * third)} ${round(points[i + 1].x)},${round(points[i + 1].y)}`
  }
  return path
}

/** A rounded upper bound for a chart axis: 1, 2, 5 or 10 times a power of ten. */
export function niceMaximum(value: number): number {
  if (value <= 0) return 4
  const power = 10 ** Math.floor(Math.log10(value))
  const step = [1, 2, 5, 10].find(multiple => multiple * power >= value) ?? 10
  return step * power
}

/** Change between the two halves of a series, or null when there is no earlier activity to compare with. */
export function halfOverHalf(counts: number[]): { current: number; previous: number; percent: number | null } {
  const middle = Math.floor(counts.length / 2)
  const previous = counts.slice(0, middle).reduce((sum, value) => sum + value, 0)
  const current = counts.slice(middle).reduce((sum, value) => sum + value, 0)
  return { current, previous, percent: previous > 0 ? Math.round(((current - previous) / previous) * 100) : null }
}

/** Describes an arc of a semicircle gauge from the left end (0) to the right end (1). */
export function gaugeArc(fraction: number, radius: number, centreX: number, centreY: number): string {
  const clamped = Math.min(1, Math.max(0, fraction))
  const angle = Math.PI * (1 - clamped)
  const endX = centreX + radius * Math.cos(angle)
  const endY = centreY - radius * Math.sin(angle)
  return `M${centreX - radius},${centreY} A${radius},${radius} 0 0 1 ${Math.round(endX * 100) / 100},${Math.round(endY * 100) / 100}`
}
