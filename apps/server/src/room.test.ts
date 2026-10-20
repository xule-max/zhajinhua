import { describe, expect, it } from 'vitest';
import { GameRoom } from './room.js';
import { RuleError } from '@zhajinhua/shared';

function roomWithTwoReadyPlayers() {
  const room = new GameRoom('ROOM', 'host', 'Host');
  const guest = room.addPlayer('Guest');
  room.setSocket('host', 'host-socket');
  room.setSocket(guest.id, 'guest-socket');
  room.setReady(guest.id, true);
  return { room, guest };
}

describe('GameRoom', () => {
  it('keeps a bounded public history across reconnects without private hand data', () => {
    const { room } = roomWithTwoReadyPlayers();
    const round = room.startRound('host');
    for (let index = 0; index < 65; index++) room.applyAction(round.currentPlayerId!, { type: 'follow' });
    expect(room.history).toHaveLength(60);
    const before = room.stateFor('host').history;
    room.setSocket('host', 'reconnected');
    expect(room.stateFor('host').history).toEqual(before);
    expect(before.every((entry) => Object.keys(entry).sort().join(',') === 'id,round,text')).toBe(true);
    expect(before.at(-1)?.text).toContain('跟注 10 分');
    const count = before.length;
    expect(() => room.applyAction(round.currentPlayerId!, { type: 'raise', amount: 1 })).toThrow();
    expect(room.history).toHaveLength(count);
    room.applyAction(round.currentPlayerId!, { type: 'compare', targetId: round.players.find((player) => player.id !== round.currentPlayerId)!.id });
    expect(room.history.at(-1)?.text).toContain('发起开牌');
    expect(JSON.stringify(room.history)).not.toMatch(/cards|Category|winnerId|loserId/);
  });
  it('counts successful rounds on the server and preserves the count on reconnect', () => {
    const { room, guest } = roomWithTwoReadyPlayers();
    expect(room.stateFor().roundNumber).toBe(0);
    expect(() => room.startRound(guest.id)).toThrow();
    expect(room.roundNumber).toBe(0);
    const round = room.startRound('host');
    expect(room.stateFor().roundNumber).toBe(1);
    expect(() => room.startRound('host')).toThrow();
    room.setSocket('host', 'replacement');
    expect(room.stateFor('host').roundNumber).toBe(1);
    room.applyAction(round.currentPlayerId!, { type: 'fold' });
    room.startRound(round.winnerId!);
    expect(room.stateFor().roundNumber).toBe(2);
  });
  it('publishes room scores after the opening ante and every action', () => {
    const { room } = roomWithTwoReadyPlayers();
    const round = room.startRound('host', 10);
    expect(room.players.map((player) => player.score)).toEqual([-10, -10]);
    expect(room.stateFor().players.map((player) => player.score)).toEqual([-10, -10]);

    const first = round.currentPlayerId!;
    room.applyAction(first, { type: 'follow' });
    const firstRoomPlayer = room.players.find((player) => player.id === first)!;
    const firstRoundPlayer = round.players.find((player) => player.id === first)!;
    expect(firstRoomPlayer.score).toBe(-20);
    expect(firstRoomPlayer.score).toBe(firstRoundPlayer.score);
  });

  it('charges a seen player double and keeps that score visible in the room state', () => {
    const { room } = roomWithTwoReadyPlayers();
    const round = room.startRound('host', 10);
    const first = round.currentPlayerId!;
    room.applyAction(first, { type: 'see' });
    room.applyAction(first, { type: 'follow' });
    expect(room.players.find((player) => player.id === first)?.score).toBe(-30);
  });

  it('rejects actions from a player who does not own the current turn', () => {
    const { room, guest } = roomWithTwoReadyPlayers();
    room.startRound('host', 10);
    const current = room.round!.currentPlayerId!;
    const other = current === guest.id ? 'host' : guest.id;
    expect(() => room.applyAction(other, { type: 'fold' })).toThrowError(RuleError);
    expect(room.round!.currentPlayerId).toBe(current);
  });

  it('starts the next round from the seat after the previous winner', () => {
    const { room } = roomWithTwoReadyPlayers();
    const seats = room.players.map((player) => player.id);
    const firstRound = room.startRound('host', 10);
    const first = firstRound.currentPlayerId!;
    const winner = seats.find((id) => id !== first)!;
    room.applyAction(first, { type: 'fold' });
    expect(room.round?.winnerId).toBe(winner);

    expect(() => room.startRound(first, 10)).toThrow('Only the winner');
    const nextRound = room.startRound(winner, 10);
    expect(nextRound.firstPlayerId).toBe(seats[(seats.indexOf(winner) + 1) % seats.length]);
  });

  it('lets a guest winner start the next round after a host folds', () => {
    const { room, guest } = roomWithTwoReadyPlayers();
    expect(() => room.startRound(guest.id)).toThrow('Only the host');
    const round = room.startRound('host');
    if (round.currentPlayerId === guest.id) room.applyAction(guest.id, { type: 'follow' });
    room.applyAction('host', { type: 'fold' });
    expect(round.winnerId).toBe(guest.id);
    expect(() => room.startRound('host')).toThrow('Only the winner');
    expect(room.startRound(guest.id).status).toBe('active');
  });

  it('hands start permission to the showdown winner only after reveal completes', () => {
    const { room } = roomWithTwoReadyPlayers();
    const round = room.startRound('host');
    const initiator = round.currentPlayerId!;
    const target = round.players.find((player) => player.id !== initiator)!.id;
    room.applyAction(initiator, { type: 'compare', targetId: target });
    expect(() => room.startRound('host')).toThrow('already active');
    for (const step of round.lastCompare!.revealOrder) room.revealCompareCard(step.playerId, step.cardIndex);
    room.completeCompareReveal();
    expect(() => room.startRound(round.lastCompare!.loserId)).toThrow('Only the winner');
    expect(room.startRound(round.winnerId!).status).toBe('active');
  });

  it('returns start permission to the host if the winner leaves', () => {
    const { room, guest } = roomWithTwoReadyPlayers();
    const round = room.startRound('host');
    if (round.currentPlayerId === guest.id) room.applyAction(guest.id, { type: 'follow' });
    room.applyAction('host', { type: 'fold' });
    room.removePlayer(guest.id);
    const replacement = room.addPlayer('Replacement');
    room.setSocket(replacement.id, 'replacement-socket');
    room.setReady(replacement.id, true);
    expect(room.startRound('host').status).toBe('active');
  });

  it('waits for an offline starter, permits explicit takeover, and keeps the absent seat and score', () => {
    let now = 1_000;
    const room = new GameRoom('LIFECYCLE', 'host', 'Host', () => now);
    const guest = room.addPlayer('Guest'), offline = room.addPlayer('Offline');
    for (const player of room.players) { room.setSocket(player.id, `socket-${player.id}`); room.setReady(player.id, true); }
    room.setSocket('host', undefined);
    expect(room.stateFor().starterClaimAt).toBe(31_000);
    expect(() => room.claimStart(guest.id)).toThrow('正在等待');
    expect(() => room.transferStart(guest.id, offline.id)).toThrow();
    now = 31_000;
    room.claimStart(guest.id);
    expect(room.stateFor()).toMatchObject({ hostId: 'host', starterId: guest.id, starterClaimAt: undefined });
    const round = room.startRound(guest.id);
    expect(round.players.map((player) => player.id)).toEqual([guest.id, offline.id]);
    expect(room.players.find((player) => player.id === 'host')?.score).toBe(0);
    room.setSocket('host', 'returned');
    expect(round.players.some((player) => player.id === 'host')).toBe(false);
    expect(() => room.claimStart('host')).toThrow('本局结束');
    expect(() => room.transferStart('host', guest.id)).toThrow('本局结束');
  });

  it('preserves the winner rotation when the winner delegates next-start permission', () => {
    const { room, guest } = roomWithTwoReadyPlayers();
    const third = room.addPlayer('Third'); room.setSocket(third.id, 'third'); room.setReady(third.id, true);
    const firstRound = room.startRound('host');
    while (firstRound.status === 'active') room.applyAction(firstRound.currentPlayerId!, { type: 'fold' });
    const winner = firstRound.winnerId!, delegate = room.players.find((player) => player.id !== winner)!;
    room.transferStart(winner, delegate.id);
    expect(room.starterId).toBe(delegate.id);
    expect(firstRound.winnerId).toBe(winner);
    expect(() => room.startRound(winner)).toThrow();
    const seats = room.players.map((player) => player.id);
    const next = room.startRound(delegate.id);
    expect(next.firstPlayerId).toBe(seats[(seats.indexOf(winner) + 1) % seats.length]);
    expect(next.players.some((player) => player.id === guest.id)).toBe(true);
  });

  it('lets remaining friends continue after an offline winner without charging or reseating that winner', () => {
    let now = 10;
    const room = new GameRoom('WINNER', 'host', 'Host', () => now);
    room.addPlayer('Second'); room.addPlayer('Third');
    for (const player of room.players) { room.setSocket(player.id, `socket-${player.id}`); room.setReady(player.id, true); }
    const first = room.startRound('host');
    while (first.status === 'active') room.applyAction(first.currentPlayerId!, { type: 'fold' });
    const winner = first.winnerId!, winnerScore = room.players.find((player) => player.id === winner)!.score;
    room.setSocket(winner, undefined);
    const delegate = room.players.find((player) => player.id !== winner)!;
    now += 30_000; room.claimStart(delegate.id);
    const seats = room.players.map((player) => player.id);
    const next = room.startRound(delegate.id);
    expect(next.firstPlayerId).toBe(seats[(seats.indexOf(winner) + 1) % seats.length]);
    expect(next.players.map((player) => player.id)).not.toContain(winner);
    expect(room.players.find((player) => player.id === winner)?.score).toBe(winnerScore);
    expect(first.winnerId).toBe(winner);
    expect(room.stateFor().sessionSummary.players.find((player) => player.id === winner)?.roundsPlayed).toBe(1);
  });

  it('cancels a takeover countdown when the starter reconnects and transfers a leaving host to an online seat', () => {
    let now = 10;
    const room = new GameRoom('ROOM', 'host', 'Host', () => now), offline = room.addPlayer('Offline'), online = room.addPlayer('Online');
    room.setSocket('host', 'host'); room.setSocket(online.id, 'online');
    room.setSocket('host', undefined); now += 30_000; room.setSocket('host', 'replacement');
    expect(room.starterClaimAt).toBeUndefined();
    expect(() => room.claimStart(online.id)).toThrow('在线');
    room.removePlayer('host');
    expect(room.hostId).toBe(online.id);
    expect(room.players.find((player) => player.id === offline.id)).toBeTruthy();
  });

  it('records completed-hand statistics once, retains departed results, and does not include unfinished wagers', () => {
    const { room } = roomWithTwoReadyPlayers();
    const round = room.startRound('host');
    expect(room.stateFor().sessionSummary.completedRounds).toBe(0);
    expect(room.stateFor().sessionSummary.players.every((player) => player.net === 0)).toBe(true);
    const loser = round.currentPlayerId!; room.applyAction(loser, { type: 'fold' });
    const summary = room.stateFor().sessionSummary;
    expect(summary.completedRounds).toBe(1);
    expect(summary.players.reduce((total, player) => total + player.net, 0)).toBe(0);
    expect(summary.players.find((player) => player.id === loser)).toMatchObject({ roundsPlayed: 1, wins: 0, net: -10, biggestLoss: -10 });
    room.completeCompareReveal();
    expect(room.stateFor().sessionSummary).toEqual(summary);
    room.renamePlayer(loser, 'Renamed'); room.removePlayer(loser);
    expect(room.stateFor().sessionSummary.players.find((player) => player.id === loser)).toMatchObject({ name: 'Renamed', present: false, net: -10 });
    room.resetScores(room.hostId);
    expect(room.stateFor().sessionSummary.completedRounds).toBe(0);
    expect(room.stateFor().sessionSummary.players.every((player) => player.net === 0)).toBe(true);
  });

  it('increments the public revision for successful mutations without changing it on rejected actions', () => {
    const { room, guest } = roomWithTwoReadyPlayers();
    let revision = room.revision;
    room.renamePlayer(guest.id, 'Renamed'); expect(room.revision).toBe(++revision);
    room.transferStart('host', guest.id); expect(room.revision).toBe(++revision);
    expect(() => room.transferStart('host', guest.id)).toThrow(); expect(room.revision).toBe(revision);
    room.startRound(guest.id); expect(room.revision).toBe(++revision);
    room.applyAction('host', { type: 'see', cardIndex: 0 }); expect(room.revision).toBe(++revision);
    expect(room.stateFor().revision).toBe(revision);
  });
});
