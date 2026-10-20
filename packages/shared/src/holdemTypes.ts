import type { Card } from './cards.js';
import type { SessionSummary } from './sessionStats.js';

export type HoldemStreet = 'preflop' | 'flop' | 'turn' | 'river' | 'showdown';
export type HoldemAction = { type: 'fold' } | { type: 'check' } | { type: 'call' } | { type: 'all-in' }
  | { type: 'bet'; to: number } | { type: 'raise'; to: number };
export interface HoldemSettings { initialStack: number; smallBlind: number; bigBlind: number }
export const DEFAULT_HOLDEM_SETTINGS: HoldemSettings = { initialStack: 2000, smallBlind: 10, bigBlind: 20 };
export interface HoldemSeatPlayer {
  id: string; name: string; seat: number; stack: number; ready: boolean; connected: boolean;
  /** Initial chips plus every confirmed rebuy; replenishing chips is not profit. */
  totalBuyIn: number; rebuyCount: number;
}
export interface HoldemRoundPlayer {
  id: string; name: string; seat: number; stack: number; startStack: number;
  streetBet: number; contribution: number; folded: boolean; allIn: boolean;
  cards?: Card[]; handCategory?: string; bestHand?: Card[]; payout?: number; roundDelta?: number;
}
export interface HoldemLegalActions {
  canFold: boolean; canCheck: boolean; canCall: boolean; canRaise: boolean; canAllIn: boolean;
  callAmount: number; minRaiseTo: number; maxRaiseTo: number;
}
export interface HoldemPot { amount: number; eligibleIds: string[]; winnerIds: string[] }
export interface HoldemPublicRound {
  status: 'active' | 'finished'; street: HoldemStreet; buttonSeat: number;
  smallBlindId?: string; bigBlindId: string; currentPlayerId?: string;
  smallBlind: number; bigBlind: number; board: Card[]; pot: number; currentBet: number; minRaiseTo: number;
  players: HoldemRoundPlayer[]; winnerIds: string[]; pots: HoldemPot[];
  legalActions?: HoldemLegalActions; showdown: boolean;
}
export interface HoldemRoomState {
  mode: 'texas-holdem'; roomId: string; hostId: string; status: 'waiting' | 'active' | 'finished';
  roundNumber: number; revision: number; settings: HoldemSettings; players: HoldemSeatPlayer[];
  round?: HoldemPublicRound;
  history: Array<{ id: number; round: number; text: string }>;
  starterId?: string;
  starterClaimAt?: number;
  sessionSummary?: SessionSummary;
}
export interface HoldemAck {
  ok: boolean; error?: { code: string; message: string }; state?: HoldemRoomState;
  roomId?: string; playerId?: string; resumeToken?: string;
}
