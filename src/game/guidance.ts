import { getLegalMoves, getPrussianEngagementMoves, validateCombinedAttack } from "./rules";
import type { GameState, HexId } from "./types";

interface AttackSuggestion {
  origin: HexId;
  target: HexId;
}

export function suggestAttack(state: GameState, attackerIds?: string[]): AttackSuggestion | null {
  if (state.prussianEngagementRequired || state.attackedThisTurn.length >= 2) return null;
  const attackState = state.phase === "attack" ? state : { ...state, phase: "attack" as const };
  const defenders = state.units.filter((unit) => unit.side !== state.activeSide && unit.hexId);

  for (const unit of state.units) {
    if (!unit.hexId || unit.side !== state.activeSide || unit.status !== "active") continue;
    if (state.attackedThisTurn.includes(unit.id) || (attackerIds && unit.id !== attackerIds[0])) continue;
    for (const defender of defenders) {
      if (defender.hexId && validateCombinedAttack(attackState, attackerIds ?? [unit.id], defender.id).legal) {
        return { origin: unit.hexId, target: defender.hexId };
      }
    }
  }
  return null;
}

interface MoveSuggestion {
  origin: HexId;
  destination: HexId;
}

export function suggestMove(state: GameState, selectedUnitId?: string): MoveSuggestion | null {
  let fallback: MoveSuggestion | null = null;

  for (const unit of state.units) {
    if (!unit.hexId || (selectedUnitId && unit.id !== selectedUnitId)) continue;
    const destinations = state.prussianEngagementRequired
      ? getPrussianEngagementMoves(state, unit)
      : getLegalMoves(state, unit.id);
    for (const destination of destinations) {
      const suggestion = { origin: unit.hexId, destination };
      fallback ??= suggestion;
      const afterMove: GameState = {
        ...state,
        prussianEngagementRequired: false,
        movedThisTurn: [...state.movedThisTurn, unit.id],
        units: state.units.map((piece) =>
          piece.id === unit.id ? { ...piece, hexId: destination } : piece
        )
      };
      // Prefer a move that lets the player attack with the same counter.
      if (suggestAttack(afterMove, [unit.id])) return suggestion;
    }
  }
  return fallback;
}

interface Guidance {
  step: "move" | "attack" | "end" | "handoff" | "decision";
  hint: string;
  hexId?: HexId;
  action?: "attackPhase" | "roll" | "end";
}

interface GuidanceContext {
  selectedUnitIds: string[];
  canRoll?: boolean;
  isRolling?: boolean;
  endTurnArmed?: boolean;
  justHandedOff?: boolean;
}

export function getTurnGuidance(
  state: GameState,
  { selectedUnitIds, canRoll, isRolling, endTurnArmed, justHandedOff }: GuidanceContext
): Guidance {
  if (state.pendingRetreat) return { step: "decision", hint: "retreat" };
  if (state.pendingPursuit) return { step: "decision", hint: "pursuit" };
  if (isRolling) return { step: "attack", hint: "rolling" };
  if (endTurnArmed) return { step: "end", hint: "confirmEnd", action: "end" };
  if (justHandedOff) return { step: "handoff", hint: "handoff" };

  if (state.phase === "move") {
    const attack = suggestAttack(state);
    const selectedId = selectedUnitIds[0];
    if (attack && state.movedThisTurn.length > 0 && !selectedId) {
      return { step: "attack", hint: "openAttack", action: "attackPhase" };
    }
    const selectedMove = selectedId ? suggestMove(state, selectedId) : null;
    if (selectedMove) {
      return {
        step: "move",
        hint: state.prussianEngagementRequired ? "engagementDestination" : "destination",
        hexId: selectedMove.destination
      };
    }
    const move = suggestMove(state);
    if (move) {
      return {
        step: "move",
        hint: state.prussianEngagementRequired
          ? "engagementUnit"
          : selectedId ? "otherMover" : "selectMover",
        hexId: move.origin
      };
    }
    if (attack) return { step: "attack", hint: "openAttack", action: "attackPhase" };
    return { step: "end", hint: "noActions", action: "end" };
  }

  if (canRoll) return { step: "attack", hint: "roll", action: "roll" };
  if (state.attackedThisTurn.length > 0 && selectedUnitIds.length === 0) {
    return {
      step: "end",
      hint: state.attackedThisTurn.length < 2 && suggestAttack(state) ? "endOrAttack" : "end",
      action: "end"
    };
  }
  if (selectedUnitIds.length > 0) {
    const attack = suggestAttack(state, selectedUnitIds);
    if (attack) return { step: "attack", hint: "selectTarget", hexId: attack.target };
  }
  const lastMover = state.movedThisTurn.at(-1);
  const attack = (lastMover ? suggestAttack(state, [lastMover]) : null) ?? suggestAttack(state);
  if (attack) {
    return {
      step: "attack",
      hint: selectedUnitIds.length > 0 ? "otherAttacker" : "selectAttacker",
      hexId: attack.origin
    };
  }
  const canReturnToMove = state.attackedThisTurn.length === 0 && state.movedThisTurn.length < 3;
  return { step: "end", hint: canReturnToMove ? "noTargets" : "end", action: "end" };
}
