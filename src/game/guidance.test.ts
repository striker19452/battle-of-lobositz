import { expect, it } from "vitest";
import { getTurnGuidance, suggestAttack, suggestMove } from "./guidance";
import { applyStartOfTurnRules, gameReducer, getUnitAt, validateAttack } from "./rules";
import { createInitialState } from "./scenario";

it("finds a legal opening move and attack across randomized deployments", () => {
  for (let seed = 1; seed <= 24; seed += 1) {
    let randomState = seed;
    const random = () => {
      randomState = (randomState * 16807) % 2147483647;
      return randomState / 2147483647;
    };
    const initial = applyStartOfTurnRules(createInitialState(random));
    const move = suggestMove(initial);
    expect(move).not.toBeNull();
    const mover = getUnitAt(initial, move!.origin)!;
    expect(suggestMove(initial, mover.id)).toEqual(move);

    const afterMove = gameReducer(initial, {
      type: "move",
      unitId: mover.id,
      destination: move!.destination
    });
    expect(getUnitAt(afterMove, move!.destination)?.id).toBe(mover.id);
    expect(getTurnGuidance(afterMove, { selectedUnitIds: [] }).action).toBe("attackPhase");

    const attackPhase = gameReducer(afterMove, { type: "setPhase", phase: "attack" });
    const attack = suggestAttack(attackPhase);
    expect(attack).not.toBeNull();
    const attacker = getUnitAt(attackPhase, attack!.origin)!;
    const target = getUnitAt(attackPhase, attack!.target)!;
    expect(validateAttack(attackPhase, attacker.id, target.id).legal).toBe(true);
    expect(suggestAttack(attackPhase, [attacker.id])?.target).toBe(attack!.target);
  }
});

it("highlights a move that unlocks a turn with the engagement requirement", () => {
  const state = createInitialState(() => 0.42);
  const attacker = state.units.find((unit) => unit.side === "prussian" && unit.kind === "infantry")!;
  const defender = state.units.find((unit) => unit.side === "austrian" && unit.kind === "infantry")!;
  const required = applyStartOfTurnRules({
    ...state,
    units: [
      { ...attacker, hexId: "4,4", stats: { ...attacker.stats, range: 2 } },
      { ...defender, hexId: "4,7" }
    ]
  });
  expect(required.prussianEngagementRequired).toBe(true);
  expect(getTurnGuidance(required, { selectedUnitIds: [] })).toMatchObject({
    hint: "engagementUnit",
    hexId: "4,4"
  });
  const destination = getTurnGuidance(required, { selectedUnitIds: [attacker.id] });
  expect(destination.hint).toBe("engagementDestination");
  expect(destination.hexId).toBeDefined();
  expect(gameReducer(required, {
    type: "move",
    unitId: attacker.id,
    destination: destination.hexId!
  }).prussianEngagementRequired).toBe(false);
});
