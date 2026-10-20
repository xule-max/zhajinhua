import type { Card } from './cards.js';
import type { GameAction, PublicRoundState } from './game.js';
import type { SessionSummary } from './sessionStats.js';

export interface RoomCreatePayload { name: string }
export interface RoomJoinPayload { roomId: string; name: string; playerId?: string; resumeToken?: string }
export interface RoomReadyPayload { ready: boolean }
export type RoomActionPayload = GameAction & { roundNumber: number; revision: number; requestId: string };

export interface RoomStateEvent {
  history?: Array<{ id: number; round: number; text: string }>;
  roundNumber?: number;
  revision?: number;
  /** The player entitled to start the next round; independent of the last winner. */
  starterId?: string;
  /** Other connected players may explicitly claim this right after this server timestamp. */
  starterClaimAt?: number;
  sessionSummary?: SessionSummary;
  roomId: string;
  hostId: string;
  status: 'waiting' | 'active' | 'finished';
  players: Array<{ id: string; name: string; score: number; ready: boolean; connected?: boolean; socketId?: string }>;
  round?: PublicRoundState;
}

export interface CompareStartEvent {
  initiatorSeen: boolean;
  targetSeen: boolean;
  initiatorId: string;
  targetId: string;
  winnerId: string;
  loserId: string;
  initiatorCategory: string;
  targetCategory: string;
  open: boolean;
  revealOrder: Array<{ playerId: string; cardIndex: number }>;
  /** Only already-seen hands that this recipient is authorized to view. */
  visibleCards?: Record<string, Card[]>;
}

export interface CompareRevealCardEvent extends Card {
  playerId: string;
  cardIndex: number;
  sequence: number;
  total: number;
}

export interface CompareFinishedEvent {
  winnerId: string;
  loserId: string;
}
