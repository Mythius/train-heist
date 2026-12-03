import type { Room } from "./rooms.ts";

/**
 * Plug your actual board game in here. The networking layer only calls these hooks;
 * it knows nothing about rules. Implement `createGame` and return a GameHandler.
 */
export interface GameHandler {
  /** A player sent a game_action. Throw an Error to reject it (message goes back to the sender). */
  onAction(playerId: string, action: unknown): void;
  /** Player left for good (or was removed after the disconnect grace period). */
  onPlayerRemoved?(playerId: string): void;
  /** Player dropped / came back; the game may pause or auto-play. */
  onPlayerConnection?(playerId: string, connected: boolean): void;
  /** State to send to one player (lets you hide other players' hidden info). */
  stateFor(playerId: string): unknown;
}

export function createGame(room: Room): GameHandler {
  // Placeholder: records actions in a log. Replace with real game logic.
  const log: { playerId: string; action: unknown }[] = [];
  return {
    onAction(playerId, action) {
      log.push({ playerId, action });
      room.broadcastState();
    },
    stateFor: () => ({ log }),
  };
}
