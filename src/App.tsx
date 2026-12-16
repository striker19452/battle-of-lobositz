import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { AttackImpactState } from "./components/AttackImpact";
import {
  CombatResult,
  type CombatReport
} from "./components/CombatResult";
import { DiceRoll } from "./components/DiceRoll";
import { DispatchLog } from "./components/DispatchLog";
import { GameBoard, type CounterMoveAnimation, type MapLocation } from "./components/GameBoard";
import { GameGuide } from "./components/GameGuide";
import { MusicToggle } from "./components/MusicToggle";
import { ObjectiveBriefing } from "./components/ObjectiveBriefing";
import { PursuitPanel } from "./components/PursuitPanel";
import { RetreatPanel } from "./components/RetreatPanel";
import { SetupDialog } from "./components/SetupDialog";
import { UnitGlyph } from "./components/UnitGlyph";
import { VictoryPanel } from "./components/VictoryPanel";
import { getTurnGuidance, suggestAttack } from "./game/guidance";
import { getNeighborIds } from "./game/hex";
import { BOARD_BY_ID } from "./game/scenario";
import {
  applyStartOfTurnRules,
  gameReducer,
  getLegalMovePaths,
  getMovementStopReasons,
  getUnit,
  getUnitAt,
  resolveAttack,
  resolveRetreatChoice,
  validateCombinedAttack
} from "./game/rules";
import {
  createInitialState,
  createInitialStateFromUnits
} from "./game/scenario";
import { crossesElevationLine } from "./game/terrainEdges";
import type {
  GameOptions,
  GamePhase,
  GameState,
  HexId,
  Locale,
  SetupMode,
  Side,
  Unit
} from "./game/types";
import { translate } from "./i18n";
import { useBackgroundMusic } from "./audio/useBackgroundMusic";

const SAVE_KEY = "lobositz-game-v2";
const MANUAL_SAVE_KEY = "lobositz-manual-save-v1";
const TURN_GUIDE_KEY = "lobositz-turn-guide-v1";
const LOCALE_KEY = "lobositz-locale";
const TURN_PHASES = [
  { phase: "move", label: "phase.moveUsage", capacity: 3, field: "movedThisTurn" },
  { phase: "attack", label: "phase.attackUsage", capacity: 2, field: "attackedThisTurn" }
] as const;

interface ManualSave {
  version: 1;
  savedAt: string;
  state: GameState;
}

type SaveNotice = "saved" | "loaded" | "invalid" | "failed" | null;
type PhaseExit = "enterCombat" | "endTurn";

function localizedSide(locale: Locale, side: Side): string {
  return translate(locale, `side.${side}`);
}

function readPreference(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeLocalValue(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function isGameState(value: unknown): value is GameState {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<GameState>;
  return (
    Number.isInteger(candidate.turn) &&
    (candidate.activeSide === "prussian" || candidate.activeSide === "austrian") &&
    (candidate.phase === "move" || candidate.phase === "attack") &&
    Array.isArray(candidate.units) &&
    candidate.units.length === 28 &&
    Array.isArray(candidate.movedThisTurn) &&
    Array.isArray(candidate.attackedThisTurn) &&
    Array.isArray(candidate.log) &&
    (candidate.winner === null ||
      candidate.winner === "prussian" ||
      candidate.winner === "austrian")
  );
}

function normalizeGameState(state: GameState): GameState {
  return {
    ...state,
    setupMode:
      state.setupMode === "historical" || state.setupMode === "free"
        ? state.setupMode
        : "random",
    options: {
      prussianMustEngage: state.options?.prussianMustEngage ?? true
    },
    prussianEngagementRequired: state.prussianEngagementRequired ?? false,
    pendingRetreat: state.pendingRetreat ?? null,
    pendingPursuit: state.pendingPursuit ?? null
  };
}

function readAutoSavedState(): GameState | null {
  try {
    const saved = localStorage.getItem(SAVE_KEY);
    if (!saved) return null;
    const parsed: unknown = JSON.parse(saved);
    return isGameState(parsed) ? normalizeGameState(parsed) : null;
  } catch {
    return null;
  }
}

function loadSavedState(): GameState {
  return readAutoSavedState() ?? createInitialState();
}

function readManualSave(): ManualSave | null {
  try {
    const saved = localStorage.getItem(MANUAL_SAVE_KEY);
    if (!saved) return null;
    const parsed = JSON.parse(saved) as Partial<ManualSave>;
    if (
      parsed.version !== 1 ||
      typeof parsed.savedAt !== "string" ||
      Number.isNaN(Date.parse(parsed.savedAt)) ||
      !isGameState(parsed.state)
    ) {
      return null;
    }
    return {
      version: 1,
      savedAt: parsed.savedAt,
      state: normalizeGameState(parsed.state)
    };
  } catch {
    return null;
  }
}

function UnitSummary({ unit, locale }: { unit: Unit; locale: Locale }) {
  const name = translate(locale, `unit.${unit.kind}`);
  return (
    <div className="unit-summary">
      <div className="unit-summary__identity" data-side={unit.side}>
        <svg className="unit-summary__emblem" viewBox="8 8 70 58" aria-hidden="true">
          <UnitGlyph kind={unit.kind} />
        </svg>
        <div>
          <strong>{name}</strong>
          <small>
            {localizedSide(locale, unit.side)} · {translate(locale, `status.${unit.status}`)}
          </small>
        </div>
        <span>{unit.id}</span>
      </div>
      <dl className="stat-row" aria-label={name}>
        {(
          [
            ["attack", unit.stats.attack],
            ["range", unit.stats.range],
            ["move", unit.stats.movement],
            ["defense", unit.stats.defense]
          ] as const
        ).map(([key, value]) => (
          <div key={key}>
            <dt>{translate(locale, `stat.${key}`)}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export default function App() {
  const [state, dispatch] = useReducer(gameReducer, undefined, loadSavedState);
  const backgroundMusic = useBackgroundMusic();
  const [locale, setLocale] = useState<Locale>(() =>
    readPreference(LOCALE_KEY) === "en" ? "en" : "zh-CN"
  );
  const [selectedUnitIds, setSelectedUnitIds] = useState<string[]>([]);
  const [targetUnitId, setTargetUnitId] = useState<string | null>(null);
  const [inspectedHexId, setInspectedHexId] = useState<HexId | null>(null);
  const [mapLocation, setMapLocation] = useState<MapLocation>();
  const [phaseExit, setPhaseExit] = useState<PhaseExit | null>(null);
  const [endTurnArmed, setEndTurnArmed] = useState(false);
  const [rollingDie, setRollingDie] = useState<number | null>(null);
  const [combatReport, setCombatReport] = useState<CombatReport | null>(null);
  const [attackImpact, setAttackImpact] = useState<AttackImpactState | null>(null);
  const [unitLayerKey, setUnitLayerKey] = useState(0);
  const [unitMoveAnimations, setUnitMoveAnimations] = useState(new Map<string, CounterMoveAnimation>());
  const [retreatDestination, setRetreatDestination] = useState<HexId | null>(null);
  const [pursuitUnitId, setPursuitUnitId] = useState<string | null>(null);
  const [manualSave, setManualSave] = useState<ManualSave | null>(readManualSave);
  const [saveNotice, setSaveNotice] = useState<SaveNotice>(null);
  const [autoSaveAvailable, setAutoSaveAvailable] = useState(true);
  const [loadArmed, setLoadArmed] = useState(false);
  const [inspectorExpanded, setInspectorExpanded] = useState(false);
  const [victoryVisible, setVictoryVisible] = useState(Boolean(state.winner));
  const [setupFlow, setSetupFlow] = useState<
    "required" | "optional" | null
  >(() => (readAutoSavedState() ? null : "required"));
  const [guideEnabled, setGuideEnabled] = useState(
    () => readPreference(TURN_GUIDE_KEY) === "on"
  );
  const [justHandedOff, setJustHandedOff] = useState(false);
  const phaseExitDialogRef = useRef<HTMLDialogElement>(null);
  const boardRef = useRef<SVGSVGElement>(null);
  const endTurnTimer = useRef<number | null>(null);
  const diceTimer = useRef<number | null>(null);
  const loadTimer = useRef<number | null>(null);
  const diceRef = useRef<HTMLDivElement | null>(null);
  const combatResultRef = useRef<HTMLDivElement | null>(null);
  const retreatRef = useRef<HTMLDivElement | null>(null);
  const pursuitRef = useRef<HTMLDivElement | null>(null);
  const dispatchLogRef = useRef<HTMLDivElement | null>(null);
  const savePanelRef = useRef<HTMLElement | null>(null);
  const unitInfoRef = useRef<HTMLElement | null>(null);
  const rulingRef = useRef<HTMLElement | null>(null);
  const terrainRef = useRef<HTMLElement | null>(null);
  const isRolling = rollingDie !== null;
  const attackBusy = isRolling || attackImpact !== null;
  const pendingRetreat = attackImpact ? null : state.pendingRetreat;
  const pendingPursuit = attackImpact ? null : state.pendingPursuit;
  const decisionPending = Boolean(pendingRetreat || pendingPursuit);
  const turnActionsLocked = attackBusy || decisionPending || Boolean(state.winner);
  const isMoving = state.phase === "move";
  const retreatKey = pendingRetreat
    ? `${pendingRetreat.defenderId}:${pendingRetreat.destinations.join(",")}`
    : "";
  const pursuitKey = pendingPursuit
    ? `${pendingPursuit.destination}:${pendingPursuit.eligibleUnitIds.join(",")}`
    : "";

  useEffect(() => {
    writeLocalValue(LOCALE_KEY, locale);
    document.documentElement.lang = locale;
  }, [locale]);

  useEffect(() => {
    if (setupFlow === "required") return;
    setAutoSaveAvailable(writeLocalValue(SAVE_KEY, JSON.stringify(state)));
  }, [setupFlow, state]);

  useEffect(() => {
    writeLocalValue(TURN_GUIDE_KEY, guideEnabled ? "on" : "off");
  }, [guideEnabled]);

  useEffect(() => {
    const dialog = phaseExitDialogRef.current;
    if (!phaseExit || !dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [phaseExit]);

  useEffect(() => {
    if (state.winner) setVictoryVisible(true);
  }, [state.winner]);

  useEffect(() => {
    if (
      setupFlow !== null ||
      !backgroundMusic.enabled ||
      backgroundMusic.status !== "idle"
    ) {
      return;
    }

    const unlockMusic = () => {
      window.removeEventListener("pointerdown", unlockMusic, true);
      window.removeEventListener("keydown", unlockMusic, true);
      void backgroundMusic.play();
    };
    window.addEventListener("pointerdown", unlockMusic, true);
    window.addEventListener("keydown", unlockMusic, true);
    return () => {
      window.removeEventListener("pointerdown", unlockMusic, true);
      window.removeEventListener("keydown", unlockMusic, true);
    };
  }, [
    backgroundMusic.enabled,
    backgroundMusic.play,
    backgroundMusic.status,
    setupFlow
  ]);

  useEffect(() => {
    setSelectedUnitIds([]);
    setTargetUnitId(null);
    setEndTurnArmed(false);
    setRollingDie(null);
    setCombatReport(null);
    setLoadArmed(false);
  }, [state.activeSide, state.turn]);

  useEffect(() => {
    if (!pendingRetreat) {
      setRetreatDestination(null);
      return;
    }
    setSelectedUnitIds([]);
    setTargetUnitId(null);
    setRetreatDestination(
      pendingRetreat.destinations.length === 1
        ? pendingRetreat.destinations[0]
        : null
    );
    const frame = window.requestAnimationFrame(() => {
      retreatRef.current?.scrollIntoView({ block: "nearest", behavior: "auto" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [retreatKey]);

  useEffect(() => {
    if (!pendingPursuit) {
      setPursuitUnitId(null);
      return;
    }
    setSelectedUnitIds([]);
    setTargetUnitId(null);
    setPursuitUnitId(
      pendingPursuit.eligibleUnitIds.length === 1
        ? pendingPursuit.eligibleUnitIds[0]
        : null
    );
    const frame = window.requestAnimationFrame(() => {
      pursuitRef.current?.scrollIntoView({ block: "nearest", behavior: "auto" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [pursuitKey]);

  useEffect(
    () => () => {
      if (endTurnTimer.current) window.clearTimeout(endTurnTimer.current);
      if (diceTimer.current) window.clearTimeout(diceTimer.current);
      if (loadTimer.current) window.clearTimeout(loadTimer.current);
    },
    []
  );

  useEffect(() => {
    if (!isRolling) return;
    const frame = window.requestAnimationFrame(() => {
      diceRef.current?.scrollIntoView({ block: "nearest", behavior: "auto" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [isRolling]);

  useEffect(() => {
    if (!combatReport || pendingRetreat || pendingPursuit) return;
    const frame = window.requestAnimationFrame(() => {
      combatResultRef.current?.scrollIntoView({
        block: "nearest",
        behavior: "auto"
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [combatReport, pendingRetreat, pendingPursuit]);

  useEffect(() => {
    if (!inspectedHexId || isRolling || combatReport) return;
    const occupyingUnit = getUnitAt(state, inspectedHexId);
    if (
      !occupyingUnit ||
      (targetUnitId !== null && selectedUnitIds.length > 0)
    ) {
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      unitInfoRef.current?.scrollIntoView({ block: "nearest", behavior: "auto" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [combatReport, isRolling, inspectedHexId, selectedUnitIds.length, state, targetUnitId]);

  useEffect(() => {
    if (
      !inspectedHexId ||
      isRolling ||
      combatReport !== null ||
      getUnitAt(state, inspectedHexId) !== undefined ||
      (targetUnitId !== null && selectedUnitIds.length > 0)
    ) {
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      terrainRef.current?.scrollIntoView({ block: "nearest", behavior: "auto" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [combatReport, isRolling, inspectedHexId, selectedUnitIds.length, state, targetUnitId]);

  const selectedUnits = selectedUnitIds
    .map((id) => getUnit(state, id))
    .filter((unit): unit is Unit => unit !== undefined);
  const selectedUnit = selectedUnits[0];
  const targetUnit = targetUnitId ? getUnit(state, targetUnitId) : undefined;
  const inspectedHex = inspectedHexId
    ? BOARD_BY_ID.get(inspectedHexId)
    : undefined;
  const inspectedUnit = inspectedHexId
    ? getUnitAt(state, inspectedHexId)
    : undefined;
  const pursuitCandidates = pendingPursuit
    ? pendingPursuit.eligibleUnitIds
        .map((id) => getUnit(state, id))
        .filter((unit): unit is Unit => unit !== undefined)
    : [];
  const retreatingDefender = pendingRetreat
    ? getUnit(state, pendingRetreat.defenderId)
    : undefined;
  const terrainDetails = useMemo(() => {
    if (!inspectedHex) return [];
    const details: Array<{
      id: string;
      label: string;
      description: string;
    }> = inspectedHex.terrain.map((terrain) => ({
      id: terrain,
      label: translate(locale, `terrain.${terrain}`),
      description: translate(locale, `terrain.detail.${terrain}`)
    }));
    if (inspectedHex.road) {
      details.push({
        id: "road",
        label: translate(locale, "terrain.road"),
        description: translate(locale, "terrain.detail.road")
      });
    }
    if (inspectedHex.bridge) {
      details.push({
        id: "bridge",
        label: translate(locale, "terrain.bridge"),
        description: translate(locale, "terrain.detail.bridge")
      });
    }
    if (inspectedHex.fieldworks) {
      details.push({
        id: "fieldworks",
        label: translate(locale, "terrain.fieldworks"),
        description: translate(locale, "terrain.detail.fieldworks")
      });
    }
    const elevationEdges = getNeighborIds(inspectedHex, BOARD_BY_ID).filter(
      (neighborId) => crossesElevationLine(inspectedHex.id, neighborId)
    ).length;
    if (elevationEdges > 0) {
      details.push({
        id: "elevation",
        label: translate(locale, "terrain.elevationLine"),
        description: translate(locale, "terrain.detail.elevationLine", {
          count: elevationEdges
        })
      });
    }
    if (inspectedHex.victory) {
      details.push({
        id: "objective",
        label: translate(locale, "terrain.objective"),
        description: translate(locale, "terrain.detail.objective")
      });
    }
    return details;
  }, [inspectedHex, locale]);
  const legalMovePaths = useMemo(
    () =>
      selectedUnitIds[0]
        ? getLegalMovePaths(state, selectedUnitIds[0])
        : new Map<HexId, HexId[]>(),
    [selectedUnitIds, state]
  );
  const attackValidation = useMemo(
    () =>
      selectedUnitIds.length > 0 && targetUnitId
        ? validateCombinedAttack(state, selectedUnitIds, targetUnitId)
        : null,
    [selectedUnitIds, state, targetUnitId]
  );
  const canRoll = attackValidation?.legal ?? false;
  const guidance = useMemo(() => {
    if (!guideEnabled || setupFlow || state.winner) return null;
    return getTurnGuidance(state, {
      selectedUnitIds,
      canRoll,
      isRolling,
      endTurnArmed,
      justHandedOff
    });
  },
    [guideEnabled, setupFlow, state, selectedUnitIds, canRoll, isRolling, endTurnArmed, justHandedOff]
  );
  useEffect(() => {
    if (!targetUnitId || selectedUnitIds.length === 0 || canRoll) return;
    const frame = window.requestAnimationFrame(() => {
      rulingRef.current?.scrollIntoView({ block: "nearest", behavior: "auto" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [canRoll, selectedUnitIds, targetUnitId]);

  function animateUnitMove(unitId: string, path: readonly HexId[], keepPreview: boolean) {
    const animation: CounterMoveAnimation = {
      path,
      keepPreview,
      onComplete: () => {
        setUnitMoveAnimations((current) => {
          if (current.get(unitId) !== animation) return current;
          const remaining = new Map(current);
          remaining.delete(unitId);
          return remaining;
        });
      }
    };
    setUnitMoveAnimations((current) => new Map(current).set(unitId, animation));
  }

  function activateHex(hexId: HexId, keepMovePreview = false) {
    setMapLocation(undefined);
    setInspectedHexId(hexId);
    if (attackBusy || state.winner) return;
    setJustHandedOff(false);
    setEndTurnArmed(false);
    const occupyingUnit = getUnitAt(state, hexId);

    if (pendingRetreat) {
      if (pendingRetreat.destinations.includes(hexId)) {
        setRetreatDestination(hexId);
      }
      return;
    }

    if (pendingPursuit) {
      if (
        occupyingUnit &&
        pendingPursuit.eligibleUnitIds.includes(occupyingUnit.id)
      ) {
        setPursuitUnitId(occupyingUnit.id);
      }
      return;
    }

    if (occupyingUnit?.side === state.activeSide) {
      const unitId = occupyingUnit.id;
      if (selectedUnitIds.includes(unitId)) {
        setSelectedUnitIds((current) =>
          current.filter((id) => id !== unitId)
        );
      } else if (state.phase === "move") {
        setSelectedUnitIds([unitId]);
      } else {
        setSelectedUnitIds((current) => [...current.slice(0, 1), unitId]);
      }
      if (state.phase === "move") setTargetUnitId(null);
      return;
    }

    const movePath = legalMovePaths.get(hexId);
    if (selectedUnit && movePath) {
      if (movePath.length > 2 || keepMovePreview) {
        animateUnitMove(selectedUnit.id, movePath, keepMovePreview);
      }
      dispatch({ type: "move", unitId: selectedUnit.id, destination: hexId });
      if (guideEnabled) setSelectedUnitIds([]);
      setTargetUnitId(null);
      return;
    }

    const nextTargetUnitId =
      state.phase === "attack" || !selectedUnit ? occupyingUnit?.id ?? null : null;
    if (nextTargetUnitId !== null && nextTargetUnitId === targetUnitId) {
      setTargetUnitId(null);
      return;
    }
    setTargetUnitId(nextTargetUnitId);
  }

  function performAttack() {
    if (
      attackBusy ||
      decisionPending ||
      selectedUnitIds.length === 0 ||
      !targetUnit?.hexId ||
      !attackValidation?.legal
    ) {
      return;
    }
    const attackerIds = [...selectedUnitIds];
    const attackers = selectedUnits;
    const defender = targetUnit;
    const targetHex = targetUnit.hexId;
    const defenderId = defender.id;
    const die = Math.floor(Math.random() * 6) + 1;
    const resolution = resolveAttack(state, attackerIds, defenderId, die);
    if (!resolution) return;
    const impactKind = attackers.every((unit) =>
      unit.kind === "cavalry" || unit.kind === "lightCavalry"
    ) ? "saber" : attackers.some((unit) => unit.kind === "artillery") ? "cannon" : "volley";
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const rollDuration = reducedMotion.matches ? 120 : 900;
    setCombatReport(null);
    setRollingDie(die);
    if (diceTimer.current) window.clearTimeout(diceTimer.current);
    diceTimer.current = window.setTimeout(() => {
      dispatch({
        type: "attack",
        attackerIds,
        defenderId,
        die
      });
      setRollingDie(null);
      setCombatReport({ attackers, defender, targetHex, resolution });
      const impact = {
        kind: impactKind,
        defender,
        effective: resolution.outcome !== "noEffect",
        lines: attackValidation.lineOfSights
      } as const;
      const finishImpact = () => setAttackImpact(null);
      setAttackImpact({
        ...impact,
        phase: "impact",
        onComplete: () => {
          if (resolution.outcome === "eliminated" && !reducedMotion.matches) {
            setAttackImpact({ ...impact, phase: "fade", onComplete: finishImpact });
            return;
          }
          finishImpact();
        }
      });
      setSelectedUnitIds([]);
      setTargetUnitId(null);
      diceTimer.current = null;
    }, rollDuration);
  }

  function hasMovementRemaining() {
    return state.units.some((unit) => getLegalMovePaths(state, unit.id).size > 0);
  }

  function changePhase(phase: GamePhase) {
    dispatch({ type: "setPhase", phase });
    setJustHandedOff(false);
    setEndTurnArmed(false);
    setSelectedUnitIds([]);
    setTargetUnitId(null);
    setRollingDie(null);
    setCombatReport(null);
  }

  function togglePhase() {
    if (isMoving && hasMovementRemaining()) {
      setPhaseExit("enterCombat");
      return;
    }
    changePhase(isMoving ? "attack" : "move");
  }

  function armOrEndTurn() {
    if (turnActionsLocked || state.prussianEngagementRequired) return;
    if (isMoving ? hasMovementRemaining() : suggestAttack(state) !== null) {
      setPhaseExit("endTurn");
      return;
    }
    if (!endTurnArmed) {
      setEndTurnArmed(true);
      if (endTurnTimer.current) window.clearTimeout(endTurnTimer.current);
      if (!guideEnabled) {
        endTurnTimer.current = window.setTimeout(() => setEndTurnArmed(false), 3500);
      }
      return;
    }
    endTurn();
  }

  function endTurn() {
    if (endTurnTimer.current) {
      window.clearTimeout(endTurnTimer.current);
      endTurnTimer.current = null;
    }
    setEndTurnArmed(false);
    setRollingDie(null);
    setCombatReport(null);
    setJustHandedOff(guideEnabled);
    dispatch({ type: "endTurn" });
  }

  function clearTransientUi() {
    setInspectorExpanded(false);
    setUnitLayerKey((current) => current + 1);
    setUnitMoveAnimations(new Map());
    setSelectedUnitIds([]);
    setTargetUnitId(null);
    setInspectedHexId(null);
    setMapLocation(undefined);
    setEndTurnArmed(false);
    setJustHandedOff(false);
    setRollingDie(null);
    setCombatReport(null);
    setAttackImpact(null);
  }

  function startNewGame(
    mode: SetupMode,
    units: Unit[] | undefined,
    options: GameOptions,
    guided = false
  ) {
    if (mode !== "random" && units?.length !== 28) return;
    backgroundMusic.restart();
    const initialState =
      mode === "random"
        ? createInitialState(Math.random, options)
        : createInitialStateFromUnits(units ?? [], mode, options);
    const nextState = applyStartOfTurnRules(initialState);
    dispatch({ type: "load", state: nextState });
    clearTransientUi();
    setGuideEnabled(guided);
    setVictoryVisible(false);
    setSetupFlow(null);
  }

  function openNewGameSetup() {
    setVictoryVisible(false);
    setSetupFlow("optional");
  }

  function chooseRetreat(destination: HexId | null) {
    if (!pendingRetreat) return;
    const choice = resolveRetreatChoice(state, destination);
    if (!choice) return;
    dispatch({ type: "retreat", destination });
    setCombatReport((current) =>
      current
        ? {
            ...current,
            resolution: {
              ...current.resolution,
              state: choice.state,
              outcome: choice.outcome,
              outcomeReason: choice.outcomeReason,
              retreatHex: choice.retreatHex
            }
          }
        : current
    );
    setInspectedHexId(destination ?? pendingRetreat.origin);
  }

  function confirmRetreat() {
    if (!retreatDestination) return;
    chooseRetreat(retreatDestination);
  }

  function confirmPursuit() {
    if (!pendingPursuit || !pursuitUnitId) return;
    dispatch({ type: "pursue", unitId: pursuitUnitId });
    setInspectedHexId(pendingPursuit.destination);
  }

  function skipPursuit() {
    if (!pendingPursuit) return;
    dispatch({ type: "pursue", unitId: null });
  }

  function saveCurrentGame() {
    if (attackBusy) return;
    const savedGame: ManualSave = {
      version: 1,
      savedAt: new Date().toISOString(),
      state
    };
    try {
      localStorage.setItem(MANUAL_SAVE_KEY, JSON.stringify(savedGame));
      setManualSave(savedGame);
      setSaveNotice("saved");
      setLoadArmed(false);
      if (loadTimer.current) window.clearTimeout(loadTimer.current);
    } catch {
      setSaveNotice("failed");
    }
  }

  function armOrLoadGame() {
    if (attackBusy || !manualSave) return;
    if (!loadArmed) {
      setLoadArmed(true);
      setSaveNotice(null);
      if (loadTimer.current) window.clearTimeout(loadTimer.current);
      loadTimer.current = window.setTimeout(() => {
        setLoadArmed(false);
        loadTimer.current = null;
      }, 3500);
      return;
    }

    if (loadTimer.current) window.clearTimeout(loadTimer.current);
    loadTimer.current = null;
    const savedGame = readManualSave();
    if (!savedGame) {
      setManualSave(null);
      setSaveNotice("invalid");
      setLoadArmed(false);
      return;
    }

    dispatch({ type: "load", state: savedGame.state });
    clearTransientUi();
    setManualSave(savedGame);
    setSaveNotice("loaded");
    setLoadArmed(false);
  }

  const manualSaveTime = manualSave
    ? new Intl.DateTimeFormat(locale, {
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit"
      }).format(new Date(manualSave.savedAt))
    : null;

  const movementRuling = selectedUnit && state.phase === "move"
    ? (legalMovePaths.size > 0
      ? "panel.move.destinations"
      : state.movedThisTurn.includes(selectedUnit.id)
        ? "panel.move.alreadyMoved"
        : state.movedThisTurn.length >= 3
          ? "panel.move.limit"
          : selectedUnit.status === "disordered"
            ? "panel.move.disordered"
            : "panel.move.blocked")
    : null;
  const rulingDistance = attackValidation?.lineOfSights[attackValidation.rejectedAttackerIndex ?? 0]?.distance ?? 0;
  const attackRuling = attackValidation
    ? translate(locale, attackValidation.key, {
        attack: attackValidation.attackFactor,
        distance: translate(locale, rulingDistance === 1 ? "sight.distance.one" : "sight.distance", {
          count: rulingDistance
        })
      })
    : null;
  const rejectedAttacker = attackValidation?.rejectedAttackerIndex === undefined
    ? undefined
    : selectedUnits[attackValidation.rejectedAttackerIndex];
  const rulingText = attackRuling
    ? selectedUnits.length > 1 && rejectedAttacker
      ? translate(locale, "attack.rulingByUnit", { unit: rejectedAttacker.id, reason: attackRuling })
      : attackRuling
    : movementRuling
      ? translate(locale, movementRuling, { count: legalMovePaths.size })
      : translate(locale, "panel.selectTarget");
  const attackLabel = isRolling
    ? "dice.rolling"
    : selectedUnits.length === 2 ? "panel.combinedAttack" : "panel.attack";
  const attackButton = targetUnit && canRoll ? (
    <button
      type="button"
      className="attack-button"
      disabled={attackBusy}
      onClick={performAttack}
    >
      {translate(locale, attackLabel, { attack: attackValidation?.attackFactor ?? 0 })}
    </button>
  ) : null;
  const pendingOrder = pendingRetreat && retreatingDefender
    ? { kind: "retreat", side: retreatingDefender.side, ref: retreatRef }
    : pendingPursuit
      ? { kind: "pursuit", side: state.activeSide, ref: pursuitRef }
      : null;
  const actingSide = pendingOrder?.side ?? state.activeSide;

  function focusPanel(panel: HTMLElement | null, expand = false) {
    if (!panel) return;
    if (expand) setInspectorExpanded(true);
    window.requestAnimationFrame(() => {
      panel.focus({ preventScroll: true });
      panel.scrollIntoView({ block: "start", behavior: "auto" });
    });
  }

  function locateOnBoard(location: MapLocation) {
    setMapLocation(location);
    setInspectorExpanded(false);
    boardRef.current?.focus({ preventScroll: true });
  }

  return (
    <div className="app-shell">
      <header className="command-bar">
        <div className="title-lockup">
          <span className="title-lockup__kicker">{translate(locale, "app.subtitle")}</span>
          <h1>{translate(locale, "app.title")}</h1>
        </div>
        <div
          className={`turn-readout turn-readout--${state.winner ?? actingSide}${state.winner ? " is-victory" : ""}`}
          aria-live={state.winner ? "assertive" : "polite"}
        >
          <strong>
            {state.winner
              ? translate(locale, "turn.winner", {
                  side: localizedSide(locale, state.winner)
                })
              : translate(locale, "turn.label", { turn: state.turn })}
          </strong>
          {state.winner ? (
            <button type="button" onClick={() => setVictoryVisible(true)}>
              {translate(locale, "victory.reopen")}
            </button>
          ) : (
            <span>
              <i className={`side-mark side-mark--${actingSide}`} aria-hidden="true" />
              {translate(locale, pendingOrder ? "turn.deciding" : "turn.active", {
                side: localizedSide(locale, actingSide)
              })}
            </span>
          )}
        </div>
        <div className="command-actions">
          <MusicToggle
            enabled={backgroundMusic.enabled}
            locale={locale}
            status={backgroundMusic.status}
            onToggle={backgroundMusic.toggle}
          />
          <button
            type="button"
            className="language-button"
            onClick={() =>
              setLocale((current) => (current === "en" ? "zh-CN" : "en"))
            }
            aria-label={translate(locale, "app.localeLabel")}
          >
            {translate(locale, "app.locale")}
          </button>
        </div>
      </header>

      <main className="game-layout" data-inspector-expanded={inspectorExpanded || undefined}>
        <div className={`battlefield-column${guidance ? " is-guided" : ""}`}>
          <nav
            className="phase-bar"
            data-phase={state.winner ? "finished" : state.phase}
            aria-label={translate(locale, "phase.actions")}
          >
            <div className="phase-track">
              {state.winner ? (
                <div className="phase-status phase-track__station" role="status">
                  <strong>{translate(locale, "phase.finished")}</strong>
                </div>
              ) : TURN_PHASES.map(({ phase, label, capacity, field }) => {
                const current = state.phase === phase;
                const used = state[field].length;
                return (
                  <div
                    key={phase}
                    className={`phase-track__station${current ? " phase-status" : ""}`}
                    data-station={phase}
                    aria-current={current ? "step" : undefined}
                    role={current ? "status" : undefined}
                  >
                    <strong>{translate(locale, `phase.${phase}`)}</strong>
                    <small>
                      <span className="phase-status__slots" aria-hidden="true">
                        {Array.from({ length: capacity }, (_, slot) => (
                          <i key={slot} className={slot < used ? "is-used" : undefined} />
                        ))}
                      </span>
                      {translate(locale, label, { count: used })}
                    </small>
                  </div>
                );
              })}
            </div>
            {pendingOrder ? (
              <button
                type="button"
                className="decision-jump"
                data-side={pendingOrder.side}
                aria-controls={`${pendingOrder.kind}-decision`}
                onClick={() => focusPanel(pendingOrder.ref.current, true)}
              >
                <i className={`side-mark side-mark--${pendingOrder.side}`} aria-hidden="true" />
                <span>
                  <small>{localizedSide(locale, pendingOrder.side)}</small>
                  <strong>{translate(locale, `dispatch.decision.${pendingOrder.kind}`)}</strong>
                </span>
                <span aria-hidden="true">↳</span>
              </button>
            ) : null}
            <div className="phase-actions" hidden={Boolean(pendingOrder || state.winner)}>
              {!state.winner && (
                <button
                  type="button"
                  className={`phase-switch-button ${guidance?.action === "attackPhase" ? "is-guide-action" : ""}`}
                  disabled={
                    turnActionsLocked ||
                    (isMoving ? state.prussianEngagementRequired : state.attackedThisTurn.length > 0)
                  }
                  onClick={togglePhase}
                >
                  {translate(locale, isMoving ? "phase.endMovement" : "phase.backToMove")}
                </button>
              )}
              {!state.winner && (
                <button
                  type="button"
                  className="guide-toggle"
                  aria-expanded={guideEnabled}
                  aria-controls="turn-guidance"
                  onClick={() => {
                    setGuideEnabled(!guideEnabled);
                    setJustHandedOff(false);
                    setEndTurnArmed(false);
                  }}
                >
                  {translate(locale, "onboarding.toggle")}
                </button>
              )}
              <button
                type="button"
                className={`end-turn-button ${endTurnArmed ? "is-armed" : ""} ${guidance?.action === "end" ? "is-guide-action" : ""}`}
                disabled={turnActionsLocked || state.prussianEngagementRequired}
                onClick={armOrEndTurn}
              >
                {translate(locale, endTurnArmed ? "turn.confirm" : "turn.end")}
              </button>
            </div>
          </nav>

          <div className="battlefield-feedback">
            <div id="turn-guidance" hidden={!guidance}>
              {guidance && (
                <div className="turn-guide" data-step={guidance.step}>
                  <span className="turn-guide__marker" aria-hidden="true" />
                  <div className="turn-guide__copy" role="status">
                    <p>{translate(locale, `onboarding.hint.${guidance.hint}`, {
                      side: localizedSide(locale, state.activeSide)
                    })}</p>
                  </div>
                  {attackButton}
                </div>
              )}
            </div>
            {!guidance && state.prussianEngagementRequired && (
              <div className="engagement-rule-notice" role="alert">
                <strong>{translate(locale, "engagement.required.title")}</strong>
                <span>{translate(locale, "engagement.required.body")}</span>
              </div>
            )}
            {!guidance && targetUnit && attackValidation && (
              <div className="combat-command">
                <p role="status">
                  {canRoll
                    ? translate(locale, "panel.attackTarget", {
                        unit: translate(locale, `unit.${targetUnit.kind}`),
                        hex: targetUnit.hexId ?? ""
                      })
                    : rulingText}
                </p>
                {attackButton}
              </div>
            )}
          </div>

          <GameBoard
            boardRef={boardRef}
            locale={locale}
            units={state.units}
            unitLayerKey={unitLayerKey}
            unitMoveAnimations={unitMoveAnimations}
            activeSide={state.activeSide}
            movedUnitIds={state.movedThisTurn}
            attackedUnitIds={state.attackedThisTurn}
            selectedUnitIds={selectedUnitIds}
            targetUnitId={targetUnitId}
            attackImpact={attackImpact}
            inspectedHexId={inspectedHexId}
            guidedHexId={guidance?.hexId}
            mapLocation={mapLocation}
            onClearMapLocation={() => setMapLocation(undefined)}
            legalMovePaths={legalMovePaths}
            getMoveStopReasons={(path) => getMovementStopReasons(state, path)}
            lineOfSights={attackValidation?.lineOfSights ?? []}
            retreatOrigin={pendingRetreat?.origin ?? null}
            retreatDestinations={pendingRetreat?.destinations ?? []}
            selectedRetreatDestination={retreatDestination}
            pursuitDestination={pendingPursuit?.destination ?? null}
            pursuitUnitIds={pendingPursuit?.eligibleUnitIds ?? []}
            selectedPursuitUnitId={pursuitUnitId}
            onHexActivate={activateHex}
          />
        </div>

        <aside className="inspector" aria-labelledby="game-intelligence-title">
          <header className="game-intelligence__heading">
            <h2 id="game-intelligence-title">{translate(locale, "panel.gameInfo")}</h2>
            <div>
              <button
                type="button"
                aria-controls="dispatch-log-anchor"
                onClick={() => focusPanel(dispatchLogRef.current, true)}
              >
                {translate(locale, "panel.logShortcut")}
              </button>
              <button
                type="button"
                aria-controls="save-panel"
                onClick={() => focusPanel(savePanelRef.current, true)}
              >
                {translate(locale, "panel.saveShortcut")}
              </button>
              <button
                type="button"
                className="inspector-resize"
                aria-expanded={inspectorExpanded}
                aria-controls="inspector-content"
                onClick={() => setInspectorExpanded(!inspectorExpanded)}
              >
                {translate(locale, inspectorExpanded ? "panel.collapse" : "panel.expand")}
              </button>
            </div>
          </header>
          <div className="inspector__scroll" id="inspector-content">
          <div
            className={`game-intelligence ${
              pendingRetreat || pendingPursuit ? "has-pending-decision" : ""
            }`}
          >

            <div className="game-intelligence__body">
          <div className="game-intelligence__focus">
          {rollingDie !== null && (
            <div ref={diceRef} className="dice-roll-anchor">
              <DiceRoll locale={locale} value={rollingDie} />
            </div>
          )}

          {pendingRetreat && retreatingDefender && (
            <div
              ref={retreatRef}
              id="retreat-decision"
              className="retreat-panel-anchor"
              tabIndex={-1}
              role="group"
              aria-labelledby="retreat-title"
            >
              <RetreatPanel
                locale={locale}
                defender={retreatingDefender}
                origin={pendingRetreat.origin}
                destinations={pendingRetreat.destinations}
                mayHold={pendingRetreat.mayHold}
                selectedDestination={retreatDestination}
                onSelect={setRetreatDestination}
                onConfirm={confirmRetreat}
                onHold={() => chooseRetreat(null)}
              />
            </div>
          )}

          {pendingPursuit && (
            <div
              ref={pursuitRef}
              id="pursuit-decision"
              className="pursuit-panel-anchor"
              tabIndex={-1}
              role="group"
              aria-labelledby="pursuit-title"
            >
              <PursuitPanel
                locale={locale}
                destination={pendingPursuit.destination}
                candidates={pursuitCandidates}
                selectedUnitId={pursuitUnitId}
                onSelect={setPursuitUnitId}
                onConfirm={confirmPursuit}
                onSkip={skipPursuit}
              />
            </div>
          )}

          {combatReport && (
            <div ref={combatResultRef} className="combat-result-anchor">
              <CombatResult locale={locale} report={combatReport} />
            </div>
          )}

          {selectedUnit ? (
            <>
              <section ref={unitInfoRef} className="selection-section">
                <div className="selection-section__heading">
                  <h2>
                    {translate(
                      locale,
                      state.phase === "attack"
                        ? "panel.primaryAttacker"
                        : "panel.selected"
                    )}
                  </h2>
                  {state.phase === "attack" && (
                    <button
                      type="button"
                      disabled={attackBusy}
                      onClick={() =>
                        setSelectedUnitIds((current) =>
                          current.filter((id) => id !== selectedUnit.id)
                        )
                      }
                    >
                      {translate(locale, "panel.removeAttacker")}
                    </button>
                  )}
                </div>
                <UnitSummary unit={selectedUnit} locale={locale} />
                {selectedUnit.hexId && (
                  <p className="terrain-line">
                    {BOARD_BY_ID.get(selectedUnit.hexId)?.terrain
                      .map((terrain) => translate(locale, `terrain.${terrain}`))
                      .join(" · ")}
                  </p>
                )}
              </section>

              {selectedUnits[1] && (
                <section className="selection-section selection-section--supporting">
                  <div className="selection-section__heading">
                    <h2>{translate(locale, "panel.supportingAttacker")}</h2>
                    <button
                      type="button"
                      disabled={attackBusy}
                      onClick={() =>
                        setSelectedUnitIds((current) =>
                          current.filter((id) => id !== selectedUnits[1].id)
                        )
                      }
                    >
                      {translate(locale, "panel.removeAttacker")}
                    </button>
                  </div>
                  <UnitSummary unit={selectedUnits[1]} locale={locale} />
                </section>
              )}

              {targetUnit && (
                <section className="selection-section selection-section--target">
                  <h2>{translate(locale, "panel.target")}</h2>
                  <UnitSummary unit={targetUnit} locale={locale} />
                </section>
              )}

              <section
                ref={rulingRef}
                className={`ruling ${attackValidation?.legal ? "is-legal" : ""}`}
              >
                <h2>{translate(locale, "panel.rules")}</h2>
                <p>{rulingText}</p>
                {attackValidation && attackValidation.lineOfSights.length > 1 && (
                  <ul className="sight-summary" aria-label={translate(locale, "sight.title")}>
                    {attackValidation.lineOfSights.map((sight, index) => {
                      const status = !sight.inRange ? "range" : sight.visible ? "clear" : "blocked";
                      const distance = translate(locale, sight.distance === 1 ? "sight.distance.one" : "sight.distance", {
                        count: sight.distance
                      });
                      return (
                        <li key={selectedUnitIds[index]} data-sight={status}>
                          <span>{selectedUnitIds[index]}</span>
                          <span>{translate(locale, `sight.${status}`, { distance })}</span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            </>
          ) : inspectedUnit ? (
            <section
              ref={unitInfoRef}
              className="selection-section unit-inspection"
            >
              <h2>{translate(locale, "panel.unitInfo")}</h2>
              <UnitSummary unit={inspectedUnit} locale={locale} />
              {inspectedUnit.hexId && (
                <p className="terrain-line">
                  {BOARD_BY_ID.get(inspectedUnit.hexId)?.terrain
                    .map((terrain) => translate(locale, `terrain.${terrain}`))
                    .join(" · ")}
                </p>
              )}
            </section>
          ) : (
            <section className="empty-selection">
              <h2>{translate(locale, state.winner ? "phase.finished" : "panel.noSelection")}</h2>
              <p>{translate(locale, state.winner
                ? "panel.noSelection.finished"
                : state.attackedThisTurn.length >= 2 ? "panel.noSelection.attackSpent" : `panel.noSelection.${state.phase}`, {
                side: localizedSide(locale, state.activeSide)
              })}</p>
            </section>
          )}

          {inspectedHex && (
            <section
              ref={terrainRef}
              className="terrain-inspector"
              aria-labelledby="terrain-inspector-title"
              aria-live="polite"
            >
              <div className="terrain-inspector__heading">
                <h2 id="terrain-inspector-title">
                  {translate(locale, "panel.terrain")}
                </h2>
                <span>
                  {translate(locale, "terrain.hex", { id: inspectedHex.id })}
                </span>
              </div>
              <dl>
                {terrainDetails.map((detail) => (
                  <div key={detail.id}>
                    <dt>
                      <i className={`terrain-swatch terrain-swatch--${detail.id}`} />
                      {detail.label}
                    </dt>
                    <dd>{detail.description}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}

          </div>
          <div className="field-notes">
            <div ref={dispatchLogRef} id="dispatch-log-anchor" tabIndex={-1} role="group" aria-labelledby="dispatch-log-title">
              <DispatchLog
                locale={locale}
                log={state.log}
                located={mapLocation?.source === "dispatch" ? mapLocation : undefined}
                onLocate={(entryId, hexId) => locateOnBoard({ source: "dispatch", entryId, hexId })}
              />
            </div>
            <ObjectiveBriefing
              locale={locale}
              state={state}
              locatedHex={mapLocation?.source === "objective" ? mapLocation.hexId : undefined}
              onLocate={(hexId) => locateOnBoard({ source: "objective", hexId })}
            />
          </div>
            </div>
          </div>

          <GameGuide locale={locale} placement="sidebar" />

          <section ref={savePanelRef} id="save-panel" className="save-panel" tabIndex={-1} aria-labelledby="save-panel-title">
            <div className="save-panel__heading">
              <div>
                <h2 id="save-panel-title">{translate(locale, "save.title")}</h2>
                <span role="status">{translate(locale, autoSaveAvailable ? "save.auto" : "save.autoFailed")}</span>
              </div>
              <time dateTime={manualSave?.savedAt}>
                {manualSaveTime
                  ? translate(locale, "save.savedAt", { time: manualSaveTime })
                  : translate(locale, "save.empty")}
              </time>
            </div>
            <div className="save-panel__actions">
              <button type="button" disabled={attackBusy} onClick={saveCurrentGame}>
                {translate(locale, "save.action")}
              </button>
              <button
                type="button"
                className={loadArmed ? "is-armed" : ""}
                disabled={attackBusy || !manualSave}
                onClick={armOrLoadGame}
              >
                {translate(
                  locale,
                  loadArmed ? "save.confirmLoad" : "save.load"
                )}
              </button>
              <button
                type="button"
                className="save-panel__new-setup"
                disabled={attackBusy}
                onClick={openNewGameSetup}
              >
                {translate(locale, "panel.reset")}
              </button>
            </div>
            {saveNotice && (
              <p className={`save-panel__notice is-${saveNotice}`} role="status">
                {translate(locale, `save.notice.${saveNotice}`)}
              </p>
            )}
          </section>

          <footer className="inspector__footer">
            <p>
              {translate(locale, "panel.scenarioNote", {
                mode: translate(locale, `setup.mode.${state.setupMode}`)
              })}
            </p>
          </footer>
          </div>
        </aside>
      </main>
      <dialog
        ref={phaseExitDialogRef}
        className="phase-exit-dialog"
        aria-labelledby="phase-exit-title"
        aria-describedby="phase-exit-details"
        onCancel={(event) => {
          event.preventDefault();
          setPhaseExit(null);
        }}
      >
        <h2 id="phase-exit-title">
          {translate(locale, isMoving
            ? phaseExit === "endTurn" ? "phase.confirmSkipToEnd" : "phase.confirmEndMovement"
            : "phase.confirmEndCombat")}
        </h2>
        <p id="phase-exit-details">
          {translate(locale, phaseExit === "enterCombat" ? "phase.confirmCombatHint" : "phase.confirmTurnHint")}
        </p>
        <div className="phase-exit-dialog__actions">
          <button type="button" onClick={() => setPhaseExit(null)}>
            {translate(locale, isMoving ? "phase.continueMoving" : "phase.continueCombat")}
          </button>
          <button
            type="button"
            onClick={() => {
              setPhaseExit(null);
              if (phaseExit === "enterCombat") changePhase("attack");
              if (phaseExit === "endTurn") endTurn();
            }}
          >
            {translate(locale, phaseExit === "endTurn" ? "turn.confirm" : "phase.enterCombat")}
          </button>
        </div>
      </dialog>
      {state.winner && victoryVisible && (
        <VictoryPanel
          locale={locale}
          winner={state.winner}
          onViewBattlefield={() => setVictoryVisible(false)}
          onRestart={openNewGameSetup}
        />
      )}
      {setupFlow && (
        <SetupDialog
          locale={locale}
          canCancel={setupFlow === "optional"}
          onCancel={() => setSetupFlow(null)}
          onLocaleToggle={() =>
            setLocale((current) => (current === "en" ? "zh-CN" : "en"))
          }
          onStart={startNewGame}
        />
      )}
    </div>
  );
}
