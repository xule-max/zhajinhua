import { describe, expect, it } from 'vitest'
import { rankPlayers, type RankingPlayer } from '../../web/src/leaderboard'

describe('room cumulative rankings', () => {
  it('ranks gains above zero and losses, retaining player metadata', () => {
    const players: RankingPlayer[] = [
      { id: 'loss', name: '小鹿', score: -120 },
      { id: 'even', name: '阿诚', score: 0 },
      { id: 'win', name: '青松', score: 120, connected: false, isSelf: true },
    ]
    expect(rankPlayers(players)).toEqual([
      { ...players[2], rank: 1 },
      { ...players[1], rank: 2 },
      { ...players[0], rank: 3 },
    ])
  })

  it('assigns tied competition ranks and preserves seat order without mutating the input', () => {
    const players = Object.freeze([
      Object.freeze({ id: 'a', name: '甲', score: -20 }),
      Object.freeze({ id: 'b', name: '乙', score: 20 }),
      Object.freeze({ id: 'c', name: '丙', score: 20 }),
      Object.freeze({ id: 'd', name: '丁', score: -20 }),
    ])
    const ranked = rankPlayers(players)
    expect(ranked.map(({ id, rank }) => [id, rank])).toEqual([['b', 1], ['c', 1], ['a', 3], ['d', 3]])
    expect(players.map(player => player.id)).toEqual(['a', 'b', 'c', 'd'])
    expect(ranked[0]).not.toBe(players[1])
  })

  it('starts tied zero scores at first place and handles an empty room', () => {
    expect(rankPlayers([{ id: 'a', name: '甲', score: 0 }, { id: 'b', name: '乙', score: 0 }]).map(player => player.rank)).toEqual([1, 1])
    expect(rankPlayers([])).toEqual([])
  })
})
