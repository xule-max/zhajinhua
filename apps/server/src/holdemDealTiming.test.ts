import { describe, expect, it } from 'vitest'
import { holdemBoardCardSchedule, holdemBoardDuration, holdemDealDuration, holdemHoleCardSchedule } from '../../web/src/holdem/dealTiming'

describe('holdem card flights', () => {
  it.each([2, 3, 4, 5, 6])('deals one card clockwise to each of %i players before starting the second pass', count => {
    const players = Array.from({ length: count }, (_, index) => `p${index}`)
    const schedule = holdemHoleCardSchedule(players)
    expect(schedule.map(card => card.playerId)).toEqual([...players, ...players])
    expect(schedule.map(card => card.index)).toEqual([...players.map(() => 0), ...players.map(() => 1)])
    expect(schedule.every((card, index) => card.arrivalMs > card.launchMs && (!index || card.arrivalMs > schedule[index - 1].arrivalMs))).toBe(true)
    expect(holdemDealDuration(count)).toBeGreaterThan(schedule.at(-1)!.arrivalMs)
    expect(JSON.stringify(schedule)).not.toMatch(/rank|suit|cards/)
  })

  it('orders only valid distinct public-card slots and completes after the last landing', () => {
    const schedule = holdemBoardCardSchedule([2, 0, 1, 1, 5, -1, 1.5])
    expect(schedule.map(card => card.index)).toEqual([0, 1, 2])
    expect(schedule.every((card, index) => !index || card.arrivalMs > schedule[index - 1].arrivalMs)).toBe(true)
    expect(holdemBoardDuration([0, 1, 2])).toBeGreaterThan(schedule.at(-1)!.arrivalMs)
    expect(holdemBoardCardSchedule([3])).toHaveLength(1)
    expect(holdemBoardCardSchedule([4])).toHaveLength(1)
  })

  it('keeps simple mode finite, simultaneous and free of private card values', () => {
    const hole = holdemHoleCardSchedule(['a', 'b', 'c'], true)
    const board = holdemBoardCardSchedule([0, 1, 2], true)
    expect(new Set([...hole, ...board].map(card => card.arrivalMs)).size).toBe(1)
    expect(holdemDealDuration(3, true)).toBeLessThan(300)
    expect(holdemBoardDuration([0, 1, 2], true)).toBeLessThan(300)
    expect(holdemDealDuration(0)).toBe(0)
    expect(holdemBoardDuration([])).toBe(0)
  })
})
