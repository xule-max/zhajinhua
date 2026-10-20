type Point = { x: number; y: number }
type Bounds = { left: number; top: number; right: number; bottom: number }
export interface PayoutRecipientAnchor {
  id: string
  avatar: Point
  seat: Bounds
  cardsBottom?: number
  isSelf?: boolean
}

/** Size includes the laurel artwork. Leave a further 12 px at viewport edges. */
export function layoutPayoutCrests(recipients: PayoutRecipientAnchor[], viewport: { width: number; height: number }, obstacles: Bounds[] = []) {
  const compact = viewport.width <= 600 || viewport.height <= 500
  const width = compact ? 144 : 164
  const height = compact ? 74 : 84
  const edge = 12
  const gap = 8
  const clamp = (point: Point): Point => ({
    x: Math.max(edge + width / 2, Math.min(viewport.width - edge - width / 2, point.x)),
    y: Math.max(edge + height / 2, Math.min(viewport.height - edge - height / 2, point.y)),
  })
  const preferred = recipients.map(recipient => clamp({
    x: recipient.avatar.x,
    y: recipient.isSelf || recipient.avatar.y > viewport.height * .6
      ? recipient.seat.top - height / 2 - gap
      : Math.max(recipient.seat.bottom, recipient.cardsBottom ?? 0) + height / 2 + gap,
  }))
  const overlaps = (a: Point, b: Point) => Math.abs(a.x - b.x) < width + gap && Math.abs(a.y - b.y) < height + gap
  const cost = (point: Point, index: number) => {
    const distance = Math.hypot(point.x - preferred[index].x, point.y - preferred[index].y)
    const seatCover = [...recipients.map(recipient => recipient.seat), ...obstacles].reduce((total, seat) => {
      const intersectionWidth = Math.max(0, Math.min(point.x + width / 2, seat.right) - Math.max(point.x - width / 2, seat.left))
      const intersectionHeight = Math.max(0, Math.min(point.y + height / 2, seat.bottom) - Math.max(point.y - height / 2, seat.top))
      return total + intersectionWidth * intersectionHeight
    }, 0)
    return distance + seatCover * 2
  }
  const gridLayouts: Point[][] = []
  for (let columns = 1; columns <= Math.min(recipients.length, Math.floor((viewport.width - edge * 2 + gap) / (width + gap))); columns++) {
    const rows = Math.ceil(recipients.length / columns)
    const blockWidth = columns * width + (columns - 1) * gap
    const blockHeight = rows * height + (rows - 1) * gap
    if (blockHeight > viewport.height - edge * 2) continue
    for (const top of new Set([edge, (viewport.height - blockHeight) / 2, viewport.height - edge - blockHeight,
      ...obstacles.flatMap(obstacle => [obstacle.bottom + gap, obstacle.top - blockHeight - gap]).map(top => Math.max(edge, Math.min(viewport.height - edge - blockHeight, top))),
    ])) {
      const left = (viewport.width - blockWidth) / 2
      gridLayouts.push(Array.from({ length: rows * columns }, (_, index) => ({
        x: left + width / 2 + index % columns * (width + gap),
        y: top + height / 2 + Math.floor(index / columns) * (height + gap),
      })))
    }
  }
  const positions: Record<string, Point> = {}
  const placed: Point[] = []
  for (const [index, recipient] of recipients.entries()) {
    const candidates = [preferred[index],
      clamp({ x: recipient.avatar.x, y: recipient.seat.top - height / 2 - gap }),
      clamp({ x: recipient.avatar.x, y: Math.max(recipient.seat.bottom, recipient.cardsBottom ?? 0) + height / 2 + gap }),
      clamp({ x: recipient.seat.left - width / 2 - gap, y: recipient.avatar.y }),
      clamp({ x: recipient.seat.right + width / 2 + gap, y: recipient.avatar.y }),
      ...gridLayouts.flat(),
    ].filter(point => !placed.some(other => overlaps(point, other)))
    candidates.sort((a, b) => cost(a, index) - cost(b, index))
    if (!candidates.length) break
    positions[recipient.id] = candidates[0]
    placed.push(candidates[0])
  }
  // An off-grid first choice can block several later winners. Repack the entire
  // group rather than stacking a later side-pot winner on an existing crest.
  if (placed.length !== recipients.length) {
    let best: { score: number; points: Record<string, Point> } | undefined
    for (const grid of gridLayouts) {
      const available = [...grid]
      const points: Record<string, Point> = {}
      let score = 0
      for (const [index, recipient] of recipients.entries()) {
        available.sort((a, b) => cost(a, index) - cost(b, index))
        const target = available.shift()!
        points[recipient.id] = target
        score += cost(target, index)
      }
      if (!best || score < best.score) best = { score, points }
    }
    if (best) Object.assign(positions, best.points)
  }
  return { width, height, compact, positions }
}
