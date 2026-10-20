/** Public, completed-hand statistics. No cards, connection tokens or unfinished wagers. */
export interface SessionPlayerSummary {
  id: string;
  name: string;
  roundsPlayed: number;
  wins: number;
  biggestWin: number;
  biggestLoss: number;
  net: number;
  totalBuyIn?: number;
  rebuyCount?: number;
  present: boolean;
}

export interface SessionSummary {
  startedAt: number;
  completedRounds: number;
  players: SessionPlayerSummary[];
}

export interface SessionParticipant {
  id: string;
  name: string;
  totalBuyIn?: number;
  rebuyCount?: number;
}

export interface SessionRoundResult {
  id: string;
  name: string;
  delta: number;
  won: boolean;
}

/** Keeps departed players and counts each finished hand exactly once. */
export class SessionStatsLedger {
  private startedAt = Date.now();
  private readonly players = new Map<string, Omit<SessionPlayerSummary, 'present'>>();
  private readonly settledRounds = new Set<number>();

  ensurePlayer(player: SessionParticipant): void {
    if (!player.id) throw new Error('A session participant needs an id');
    const row = this.players.get(player.id) ?? {
      id: player.id, name: player.name, roundsPlayed: 0, wins: 0, biggestWin: 0, biggestLoss: 0, net: 0,
    };
    row.name = player.name;
    if (player.totalBuyIn !== undefined) {
      if (!Number.isSafeInteger(player.totalBuyIn) || player.totalBuyIn < 0) throw new Error('Invalid total buy-in');
      row.totalBuyIn = player.totalBuyIn;
    }
    if (player.rebuyCount !== undefined) {
      if (!Number.isSafeInteger(player.rebuyCount) || player.rebuyCount < 0) throw new Error('Invalid rebuy count');
      row.rebuyCount = player.rebuyCount;
    }
    this.players.set(player.id, row);
  }

  settle(roundNumber: number, results: readonly SessionRoundResult[]): void {
    if (this.settledRounds.has(roundNumber)) return;
    if (!Number.isSafeInteger(roundNumber) || roundNumber < 1 || !results.length ||
      new Set(results.map((player) => player.id)).size !== results.length ||
      results.some((player) => !player.id || !Number.isSafeInteger(player.delta) ||
        !Number.isSafeInteger((this.players.get(player.id)?.net ?? 0) + player.delta))) {
      throw new Error('Invalid session settlement');
    }
    for (const result of results) {
      this.ensurePlayer(result);
      const row = this.players.get(result.id)!;
      row.roundsPlayed++;
      if (result.won) row.wins++;
      row.biggestWin = Math.max(row.biggestWin, result.delta);
      row.biggestLoss = Math.min(row.biggestLoss, result.delta);
      row.net += result.delta;
    }
    this.settledRounds.add(roundNumber);
  }

  snapshot(currentPlayers: readonly SessionParticipant[]): SessionSummary {
    for (const player of currentPlayers) this.ensurePlayer(player);
    const present = new Set(currentPlayers.map((player) => player.id));
    return {
      startedAt: this.startedAt,
      completedRounds: this.settledRounds.size,
      players: [...this.players.values()].map((player) => ({ ...player, present: present.has(player.id) })),
    };
  }

  reset(players: readonly SessionParticipant[]): void {
    this.players.clear();
    this.settledRounds.clear();
    this.startedAt = Date.now();
    for (const player of players) this.ensurePlayer(player);
  }
}
