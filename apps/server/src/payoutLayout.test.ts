import { describe, expect, it } from 'vitest'
import { layoutPayoutCrests, type PayoutRecipientAnchor } from '../../web/src/components/payoutLayout'

function expectFits(recipients: PayoutRecipientAnchor[], viewport: { width: number; height: number }) {
  const result = layoutPayoutCrests(recipients, viewport)
  const points = recipients.map(recipient => result.positions[recipient.id])
  expect(points.every(Boolean)).toBe(true)
  for (const point of points) {
    expect(point.x - result.width / 2).toBeGreaterThanOrEqual(12)
    expect(point.x + result.width / 2).toBeLessThanOrEqual(viewport.width - 12)
    expect(point.y - result.height / 2).toBeGreaterThanOrEqual(12)
    expect(point.y + result.height / 2).toBeLessThanOrEqual(viewport.height - 12)
  }
  for (let first = 0; first < points.length; first++) for (let second = first + 1; second < points.length; second++) {
    expect(Math.abs(points[first].x - points[second].x) >= result.width + 7.99 || Math.abs(points[first].y - points[second].y) >= result.height + 7.99).toBe(true)
  }
  return result
}

describe('payout crest layout', () => {
  for (const [width, height] of [[320, 568], [375, 812], [844, 390], [1280, 720]]) {
    it(`keeps six nearby winners separated inside ${width} x ${height}`, () => {
      const recipients = Array.from({ length: 6 }, (_, index) => ({
        id: String(index), avatar: { x: width / 2 + index * 5, y: 45 + index * 2 },
        seat: { left: width / 2 - 40 + index * 5, right: width / 2 + 40 + index * 5, top: 20, bottom: 80 }, cardsBottom: 110,
      }))
      expectFits(recipients, { width, height })
    })
    it(`keeps top and bottom winners safe at ${width} x ${height}`, () => {
      const result = expectFits([
        { id: 'top', avatar: { x: 15, y: 14 }, seat: { left: 0, right: 65, top: 0, bottom: 40 }, cardsBottom: 60 },
        { id: 'self', avatar: { x: width - 10, y: height - 12 }, seat: { left: width - 75, right: width, top: height - 70, bottom: height }, isSelf: true },
      ], { width, height })
      expect(result.positions.top.y).toBeGreaterThan(60)
      expect(result.positions.self.y).toBeLessThan(height - 70)
    })
  }
  it('prefers free space beyond cards and above the self seat without covering either seat', () => {
    const result = expectFits([
      { id: 'top', avatar: { x: 200, y: 80 }, seat: { left: 160, right: 240, top: 50, bottom: 110 }, cardsBottom: 150 },
      { id: 'self', avatar: { x: 200, y: 650 }, seat: { left: 160, right: 240, top: 610, bottom: 690 }, isSelf: true },
    ], { width: 400, height: 800 })
    expect(result.positions.top.y - result.height / 2).toBeGreaterThanOrEqual(150)
    expect(result.positions.self.y + result.height / 2).toBeLessThanOrEqual(610)
  })
  it('handles no winners and preserves distinct ids', () => {
    expect(layoutPayoutCrests([], { width: 375, height: 812 }).positions).toEqual({})
  })
  it('uses the free band below public cards rather than covering the board or avatar on a small phone', () => {
    const result = layoutPayoutCrests([
      { id: 'winner', avatar: { x: 160, y: 100 }, seat: { left: 115, right: 205, top: 70, bottom: 140 }, cardsBottom: 170 },
    ], { width: 320, height: 568 }, [
      { left: 0, right: 320, top: 0, bottom: 52 },
      { left: 24, right: 296, top: 200, bottom: 270 },
      { left: 0, right: 320, top: 450, bottom: 568 },
    ])
    expect(result.positions.winner.y - result.height / 2).toBeGreaterThan(270)
    expect(result.positions.winner.y + result.height / 2).toBeLessThan(450)
  })
})
