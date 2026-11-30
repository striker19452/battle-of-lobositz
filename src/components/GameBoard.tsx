import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent
} from "react";
import {
  MAP_HEIGHT,
  MAP_WIDTH,
  hexPolygonPoints
} from "../game/hex";
import { BOARD_BY_ID, BOARD_CELLS } from "../game/scenario";
import type {
  HexId,
  LineOfSightResult,
  Locale,
  Unit,
  UnitKind
} from "../game/types";
import { translate } from "../i18n";
import { AttackImpact, useAttackAnimationCompletion, type AttackImpactState } from "./AttackImpact";

interface Camera {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Point {
  x: number;
  y: number;
}

export interface CounterMoveAnimation {
  path: readonly HexId[];
  keepPreview: boolean;
  onComplete: () => void;
}

interface DragStart {
  pointer: Point;
  camera: Camera;
}

interface PinchStart {
  distance: number;
  midpoint: Point;
  camera: Camera;
}

interface GameBoardProps {
  locale: Locale;
  units: Unit[];
  unitLayerKey?: number;
  unitMoveAnimations?: ReadonlyMap<string, CounterMoveAnimation>;
  activeSide: Unit["side"];
  movedUnitIds: string[];
  attackedUnitIds: string[];
  selectedUnitIds: string[];
  targetUnitId: string | null;
  attackImpact?: AttackImpactState | null;
  inspectedHexId: HexId | null;
  guidedHexId?: HexId;
  legalMoves?: ReadonlySet<HexId>;
  legalMovePaths?: ReadonlyMap<HexId, readonly HexId[]>;
  lineOfSights: LineOfSightResult[];
  retreatOrigin: HexId | null;
  retreatDestinations: HexId[];
  selectedRetreatDestination: HexId | null;
  pursuitDestination: HexId | null;
  pursuitUnitIds: string[];
  selectedPursuitUnitId: string | null;
  helpText?: string;
  onHexActivate: (id: HexId, keepMovePreview?: boolean) => void;
}

const LANDSCAPE_BOARD_QUERY =
  "(hover: hover) and (pointer: fine) and (min-width: 700px), " +
  "(orientation: landscape) and (min-width: 700px) and (min-height: 500px)";
const TAP_DISTANCE = 5;
const COUNTER_SCALE = 1.42;
const COUNTER_STEP_DURATION = 190;
const OBJECTIVE_CELLS = BOARD_CELLS.filter((cell) => cell.victory);

function counterTransform({ x, y }: Point): string {
  const scaledCenter = 42 * COUNTER_SCALE;
  return `matrix(${COUNTER_SCALE}, 0, 0, ${COUNTER_SCALE}, ${x - scaledCenter}, ${y - scaledCenter})`;
}

function pointerHexId(target: EventTarget): HexId | null {
  const hit = (target as Element).closest?.(".hex-hit");
  const id = hit?.getAttribute("data-hex-id") as HexId | null | undefined;
  return id && BOARD_BY_ID.has(id) ? id : null;
}

function MovePreview({ path, showDestinationBorder = false }: {
  path: readonly HexId[];
  showDestinationBorder?: boolean;
}) {
  const centers = path.map((id) => BOARD_BY_ID.get(id)!.center);
  const points = centers.map(({ x, y }) => `${x},${y}`).join(" ");
  const destination = centers[centers.length - 1];

  return (
    <g className="move-preview" aria-hidden="true" pointerEvents="none">
      {showDestinationBorder && (
        <polygon className="move-preview__border" points={hexPolygonPoints(destination)} />
      )}
      <polyline className="move-preview__outline" points={points} />
      <polyline className="move-preview__line" points={points} />
      {centers.slice(1, -1).map(({ x, y }) => (
        <circle key={`${x},${y}`} className="move-preview__waypoint" cx={x} cy={y} r="10" />
      ))}
      <circle className="move-preview__destination" cx={destination.x} cy={destination.y} r="17" />
    </g>
  );
}

function prefersLandscapeBoard(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia(LANDSCAPE_BOARD_QUERY).matches
  );
}

function getBoardDimensions(landscape: boolean): Point {
  return landscape
    ? { x: MAP_HEIGHT, y: MAP_WIDTH }
    : { x: MAP_WIDTH, y: MAP_HEIGHT };
}

function getFullCamera(landscape: boolean): Camera {
  const dimensions = getBoardDimensions(landscape);
  return {
    x: 0,
    y: 0,
    width: dimensions.x,
    height: dimensions.y
  };
}

function clampCamera(camera: Camera, landscape: boolean): Camera {
  const dimensions = getBoardDimensions(landscape);
  const width = Math.min(
    dimensions.x,
    Math.max(dimensions.x / 4, camera.width)
  );
  const height = (width / dimensions.x) * dimensions.y;
  return {
    width,
    height,
    x: Math.min(dimensions.x - width, Math.max(0, camera.x)),
    y: Math.min(dimensions.y - height, Math.max(0, camera.y))
  };
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function UnitGlyph({ kind }: { kind: UnitKind }) {
  if (kind === "artillery") {
    return (
      <g className="unit-glyph">
        <circle cx="42" cy="40" r="12" fill="none" stroke="currentColor" strokeWidth="4" />
        <circle cx="42" cy="40" r="3" />
        <path d="M20 30h29l17-9 2 5-17 11H20z" />
      </g>
    );
  }

  if (kind === "cavalry" || kind === "lightCavalry") {
    return (
      <g className="unit-glyph">
        <path d="M25 51c2-15 9-25 23-27l8-8 8 3-3 10c7 5 7 14 1 20l-8-5-6 10H35l-3-10z" />
        <circle cx="41" cy="16" r="5" />
        <path d="M37 21l7 16M50 27l-8 12" fill="none" stroke="currentColor" strokeWidth="4" />
      </g>
    );
  }

  const count = kind === "lightInfantry" ? 2 : 3;
  return (
    <g className="unit-glyph">
      {Array.from({ length: count }, (_, index) => {
        const x = 31 + index * 11;
        return (
          <g key={x}>
            <circle cx={x} cy="26" r="5" />
            <path
              d={`M${x} 32v22M${x - 6} 39l6-5 6 5M${x} 54l-5 10M${x} 54l5 10`}
              fill="none"
              stroke="currentColor"
              strokeWidth="3.4"
              strokeLinecap="round"
            />
          </g>
        );
      })}
    </g>
  );
}

function Counter({
  locale,
  unit,
  moved,
  attacked,
  selected,
  active,
  selectionIndex,
  retreating,
  pursuitCandidate,
  pursuitSelected,
  attackImpact,
  moveAnimation,
  landscape
}: {
  locale: Locale;
  unit: Unit;
  moved: boolean;
  attacked: boolean;
  selected: boolean;
  active: boolean;
  selectionIndex?: number;
  retreating: boolean;
  pursuitCandidate: boolean;
  pursuitSelected: boolean;
  attackImpact: AttackImpactState | null;
  moveAnimation?: CounterMoveAnimation;
  landscape: boolean;
}) {
  const fading = attackImpact?.phase === "fade";
  const counterRef = useAttackAnimationCompletion(fading ? attackImpact.onComplete : undefined);
  const movingToDestination = moveAnimation !== undefined && moveAnimation.path.at(-1) === unit.hexId;
  const followsRoute = movingToDestination && moveAnimation.path.length > 2;

  useLayoutEffect(() => {
    if (!moveAnimation) return;
    const counter = counterRef.current;
    if (!movingToDestination || !counter || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      moveAnimation.onComplete();
      return;
    }

    const playback = followsRoute
      ? counter.animate?.(moveAnimation.path.map((hexId) => ({
          transform: counterTransform(BOARD_BY_ID.get(hexId)!.center),
          easing: "ease-in-out"
        })), { duration: (moveAnimation.path.length - 1) * COUNTER_STEP_DURATION })
      : counter.getAnimations?.().find((animation) =>
          "transitionProperty" in animation && animation.transitionProperty === "transform"
        );
    if (!playback) {
      moveAnimation.onComplete();
      return;
    }
    let active = true;
    const finish = () => {
      if (active) moveAnimation.onComplete();
    };
    void playback.finished.then(finish, finish);
    return () => {
      active = false;
      playback.cancel();
    };
  }, [counterRef, followsRoute, moveAnimation, movingToDestination]);

  if (!unit.hexId) return null;
  const cell = BOARD_BY_ID.get(unit.hexId);
  if (!cell) return null;
  const landscapeRotation = landscape ? -90 : 0;
  const counterRotation =
    landscapeRotation + (unit.status === "disordered" ? 90 : 0);
  const actionMarkers = [
    moved
      ? {
          key: "moved",
          label: locale === "zh-CN" ? "移" : "M"
        }
      : null,
    attacked
      ? {
          key: "attacked",
          label: locale === "zh-CN" ? "攻" : "A"
        }
      : null
  ].filter((marker): marker is { key: string; label: string } => marker !== null);

  return (
    <g
      ref={counterRef}
      className={[
        "counter",
        `counter--${unit.side}`,
        selected ? "is-selected" : "",
        selectionIndex === 1 ? "is-supporting" : "",
        retreating ? "is-retreating" : "",
        pursuitCandidate ? "is-pursuit-candidate" : "",
        pursuitSelected ? "is-pursuit-selected" : "",
        active ? "is-active-side" : "",
        unit.status === "disordered" ? "is-disordered" : "",
        fading ? "is-fading" : "",
        followsRoute ? "is-following-route" : ""
      ].join(" ")}
      transform={counterTransform(cell.center)}
      pointerEvents="none"
      data-unit-id={unit.id}
      data-unit-kind={unit.kind}
      data-unit-side={unit.side}
      data-hex-id={unit.hexId}
      data-moved={moved || undefined}
      data-attacked={attacked || undefined}
    >
      <g transform={`rotate(${counterRotation} 42 42)`}>
        <rect className="counter__shadow" x="4" y="5" width="78" height="78" rx="8" />
        <rect className="counter__body" x="2" y="2" width="78" height="78" rx="7" />
        <path className="counter__band" d="M2 60h78v20H2z" />
        <UnitGlyph kind={unit.kind} />
        {unit.kind === "grenadier" && <text className="counter__badge" x="62" y="20">G</text>}
        {(unit.kind === "lightInfantry" || unit.kind === "lightCavalry") && (
          <text className="counter__badge counter__badge--light" x="62" y="20">L</text>
        )}
        <text className="counter__defense" x="11" y="18">{unit.stats.defense}</text>
        <text className="counter__stat" x="12" y="75">{unit.stats.attack}</text>
        <text className="counter__stat" x="40" y="75" textAnchor="middle">{unit.stats.range}</text>
        <text className="counter__stat" x="70" y="75" textAnchor="end">{unit.stats.movement}</text>
        {selectionIndex !== undefined && (
          <g className="counter__selection-index">
            <circle cx="79" cy="42" r="11" />
            <text x="79" y="47" textAnchor="middle">{selectionIndex + 1}</text>
          </g>
        )}
      </g>
      {actionMarkers.length > 0 && (
        <g
          className="counter__action-markers"
          transform={`rotate(${landscapeRotation} 42 42)`}
          aria-hidden="true"
        >
          {actionMarkers.map((marker, index) => {
            const x = actionMarkers.length === 1 ? 42 : 31 + index * 22;
            return (
              <g
                key={marker.key}
                className={`counter__action-marker counter__action-marker--${marker.key}`}
              >
                <circle cx={x} cy="3" r="10" />
                <text x={x} y="7" textAnchor="middle">{marker.label}</text>
              </g>
            );
          })}
        </g>
      )}
      {attackImpact?.phase === "impact" && (
        <AttackImpact
          kind={attackImpact.kind}
          rotation={landscapeRotation}
          onComplete={attackImpact.onComplete}
        />
      )}
    </g>
  );
}

export function GameBoard({
  locale,
  units,
  unitLayerKey,
  unitMoveAnimations,
  activeSide,
  movedUnitIds,
  attackedUnitIds,
  selectedUnitIds,
  targetUnitId,
  attackImpact = null,
  inspectedHexId,
  guidedHexId,
  legalMoves,
  legalMovePaths,
  lineOfSights,
  retreatOrigin,
  retreatDestinations,
  selectedRetreatDestination,
  pursuitDestination,
  pursuitUnitIds,
  selectedPursuitUnitId,
  helpText,
  onHexActivate
}: GameBoardProps) {
  const [landscape, setLandscape] = useState(prefersLandscapeBoard);
  const [camera, setCamera] = useState<Camera>(() =>
    getFullCamera(prefersLandscapeBoard())
  );
  const [hoveredHexId, setHoveredHexId] = useState<HexId | null>(null);
  const [tappedMovePath, setTappedMovePath] = useState<readonly HexId[] | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const pointers = useRef(new Map<number, Point>());
  const dragStart = useRef<DragStart | null>(null);
  const pinchStart = useRef<PinchStart | null>(null);
  const pressedLocation = useRef<{ pointerId: number; hexId: HexId | null; point: Point } | null>(null);
  const tappedDestination = tappedMovePath?.at(-1);
  const touchPreview = tappedDestination && legalMovePaths?.get(tappedDestination) === tappedMovePath
    ? tappedMovePath
    : null;

  useEffect(() => {
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    ) {
      return;
    }

    const media = window.matchMedia(LANDSCAPE_BOARD_QUERY);
    const handleChange = (event: MediaQueryListEvent) => {
      setLandscape(event.matches);
      setCamera(getFullCamera(event.matches));
      setHoveredHexId(null);
      pointers.current.clear();
      dragStart.current = null;
      pinchStart.current = null;
      pressedLocation.current = null;
    };
    media.addEventListener("change", handleChange);
    return () => media.removeEventListener("change", handleChange);
  }, []);

  const targetUnit = units.find((unit) => unit.id === targetUnitId);
  const impactDefender = attackImpact?.defender;
  // Keep the eliminated defender visible through the impact and fade.
  const displayedUnits = impactDefender
    ? units.map((unit) => unit.id === impactDefender.id && !unit.hexId ? impactDefender : unit)
    : units;
  const guidedCell = guidedHexId ? BOARD_BY_ID.get(guidedHexId) : undefined;

  useEffect(() => {
    if (!guidedCell) return;
    const { x, y } = guidedCell.center;
    const center = landscape ? { x: MAP_HEIGHT - y, y: x } : { x, y };
    setCamera((current) => {
      const insetX = current.width * 0.08;
      const insetY = current.height * 0.08;
      if (
        center.x >= current.x + insetX && center.x <= current.x + current.width - insetX &&
        center.y >= current.y + insetY && center.y <= current.y + current.height - insetY
      ) return current;
      return clampCamera({
        ...current,
        x: center.x - current.width / 2,
        y: center.y - current.height / 2
      }, landscape);
    });
  }, [guidedCell, landscape]);

  const blockerSet = useMemo(
    () =>
      new Set(
        lineOfSights.flatMap((lineOfSight) =>
          lineOfSight.visible ? [] : lineOfSight.blockers
        )
      ),
    [lineOfSights]
  );

  const setZoom = useCallback((factor: number, anchor = { x: 0.5, y: 0.5 }) => {
    setCamera((current) => {
      const width = current.width / factor;
      const height = current.height / factor;
      const worldX = current.x + current.width * anchor.x;
      const worldY = current.y + current.height * anchor.y;
      return clampCamera({
        x: worldX - width * anchor.x,
        y: worldY - height * anchor.y,
        width,
        height
      }, landscape);
    });
  }, [landscape]);

  function eventPoint(event: ReactPointerEvent<SVGSVGElement>): Point {
    return { x: event.clientX, y: event.clientY };
  }

  function onPointerDown(event: ReactPointerEvent<SVGSVGElement>) {
    setHoveredHexId(null);
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = eventPoint(event);
    pointers.current.set(event.pointerId, point);
    const activePointers = [...pointers.current.values()];
    if (activePointers.length === 1) {
      pressedLocation.current = {
        pointerId: event.pointerId,
        hexId: pointerHexId(event.target),
        point
      };
      dragStart.current = { pointer: point, camera };
      pinchStart.current = null;
    } else if (activePointers.length === 2) {
      pressedLocation.current = null;
      pinchStart.current = {
        distance: distance(activePointers[0], activePointers[1]),
        midpoint: midpoint(activePointers[0], activePointers[1]),
        camera
      };
      dragStart.current = null;
    }
  }

  function onPointerMove(event: ReactPointerEvent<SVGSVGElement>) {
    if (!pointers.current.has(event.pointerId)) {
      if (
        event.pointerType === "mouse" &&
        event.buttons === 0 &&
        pointers.current.size === 0 &&
        legalMovePaths
      ) {
        const id = pointerHexId(event.target);
        setTappedMovePath(null);
        setHoveredHexId(id && legalMovePaths.has(id) ? id : null);
      }
      return;
    }
    pointers.current.set(event.pointerId, eventPoint(event));
    const activePointers = [...pointers.current.values()];
    const rect = event.currentTarget.getBoundingClientRect();

    if (activePointers.length === 1 && dragStart.current) {
      const dx = activePointers[0].x - dragStart.current.pointer.x;
      const dy = activePointers[0].y - dragStart.current.pointer.y;
      if (Math.hypot(dx, dy) > TAP_DISTANCE) {
        pressedLocation.current = null;
      }
      if (event.pointerType === "touch" && pressedLocation.current) return;

      setCamera(
        clampCamera({
          ...dragStart.current.camera,
          x: dragStart.current.camera.x - (dx / rect.width) * dragStart.current.camera.width,
          y: dragStart.current.camera.y - (dy / rect.height) * dragStart.current.camera.height
        }, landscape)
      );
    } else if (activePointers.length === 2 && pinchStart.current) {
      const currentDistance = distance(activePointers[0], activePointers[1]);
      const currentMidpoint = midpoint(activePointers[0], activePointers[1]);
      const scale = currentDistance / Math.max(1, pinchStart.current.distance);
      const width = pinchStart.current.camera.width / scale;
      const height = pinchStart.current.camera.height / scale;
      const startRectX = (pinchStart.current.midpoint.x - rect.left) / rect.width;
      const startRectY = (pinchStart.current.midpoint.y - rect.top) / rect.height;
      const currentRectX = (currentMidpoint.x - rect.left) / rect.width;
      const currentRectY = (currentMidpoint.y - rect.top) / rect.height;
      const worldX =
        pinchStart.current.camera.x + pinchStart.current.camera.width * startRectX;
      const worldY =
        pinchStart.current.camera.y + pinchStart.current.camera.height * startRectY;
      setCamera(
        clampCamera({
          x: worldX - width * currentRectX,
          y: worldY - height * currentRectY,
          width,
          height
        }, landscape)
      );
    }
  }

  function activateHex(hexId: HexId, touch = false) {
    const path = touch ? legalMovePaths?.get(hexId) : undefined;
    if (path && path !== touchPreview) {
      setTappedMovePath(path);
      return;
    }
    setTappedMovePath(null);
    onHexActivate(hexId, path !== undefined);
  }

  function onPointerUp(
    event: ReactPointerEvent<SVGSVGElement>,
    allowTap = true
  ) {
    const location = pressedLocation.current;
    pointers.current.delete(event.pointerId);
    pressedLocation.current = null;
    const remaining = [...pointers.current.values()];
    pinchStart.current = null;
    dragStart.current =
      remaining.length === 1 ? { pointer: remaining[0], camera } : null;
    if (!allowTap || location?.pointerId !== event.pointerId) return;

    const touch = event.pointerType === "touch";
    if (touch && distance(location.point, eventPoint(event)) > TAP_DISTANCE) return;

    if (location.hexId) {
      activateHex(location.hexId, touch);
    } else if (touch) {
      setTappedMovePath(null);
    }
  }

  function onWheel(event: WheelEvent<SVGSVGElement>) {
    event.preventDefault();
    setHoveredHexId(null);
    const rect = event.currentTarget.getBoundingClientRect();
    setZoom(Math.exp(-event.deltaY * 0.001), {
      x: (event.clientX - rect.left) / rect.width,
      y: (event.clientY - rect.top) / rect.height
    });
  }

  const renderedLines = lineOfSights.map((lineOfSight) => ({
    lineOfSight,
    points: lineOfSight.chosenPath
      .map((id) => BOARD_BY_ID.get(id)?.center)
      .filter((point): point is Point => point !== undefined)
      .map((point) => `${point.x},${point.y}`)
      .join(" ")
  }));
  const legalDestinations = legalMovePaths ?? legalMoves;
  const hoverPreview = hoveredHexId ? legalMovePaths?.get(hoveredHexId) : undefined;
  const previewPath = hoverPreview ?? touchPreview;

  const fullCamera = getFullCamera(landscape);
  const boardTransform = landscape
    ? `translate(${MAP_HEIGHT} 0) rotate(90)`
    : undefined;

  return (
    <section
      className={`board-frame ${landscape ? "is-landscape" : "is-portrait"}`}
      data-board-orientation={landscape ? "landscape" : "portrait"}
      aria-label={translate(locale, "board.label")}
    >
      <svg
        ref={svgRef}
        className="game-board"
        viewBox={`${camera.x} ${camera.y} ${camera.width} ${camera.height}`}
        preserveAspectRatio="xMidYMid meet"
        role="application"
        aria-label={translate(locale, "board.label")}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerLeave={() => setHoveredHexId(null)}
        onPointerUp={onPointerUp}
        onPointerCancel={(event) => onPointerUp(event, false)}
        onWheel={onWheel}
      >
        <g className="board-orientation" transform={boardTransform}>
          <image
            href={`${import.meta.env.BASE_URL}assets/field.webp`}
            width={MAP_WIDTH}
            height={MAP_HEIGHT}
          />
          <g className="hex-layer">
            {BOARD_CELLS.map((cell) => {
              const occupyingUnit = units.find(
                (unit) => unit.hexId === cell.id
              );
              const selectionIndex = occupyingUnit
                ? selectedUnitIds.indexOf(occupyingUnit.id)
                : -1;
              const selected = selectionIndex >= 0;
              const target = occupyingUnit?.id === targetUnitId;
              const pursuitCandidate = occupyingUnit
                ? pursuitUnitIds.includes(occupyingUnit.id)
                : false;
              const touchDestination = touchPreview !== null && cell.id === tappedDestination;
              const classes = [
                "hex-hit",
                legalDestinations?.has(cell.id) ? "is-legal" : "",
                touchDestination ? "is-touch-destination" : "",
                selected ? "is-selected" : "",
                selectionIndex === 1 ? "is-supporting" : "",
                target ? "is-target" : "",
                blockerSet.has(cell.id) ? "is-blocker" : "",
                cell.id === retreatOrigin ? "is-retreat-origin" : "",
                retreatDestinations.includes(cell.id)
                  ? "is-retreat-destination"
                  : "",
                cell.id === selectedRetreatDestination
                  ? "is-retreat-selected"
                  : "",
                pursuitCandidate ? "is-pursuit-candidate" : "",
                cell.id === pursuitDestination
                  ? "is-pursuit-destination"
                  : "",
                occupyingUnit?.id === selectedPursuitUnitId
                  ? "is-pursuit-selected"
                  : "",
                cell.id === inspectedHexId ? "is-inspected" : "",
                cell.terrain.includes("elbe") ? "is-impassable" : ""
              ].join(" ");
              const terrain = cell.terrain
                .map((kind) => translate(locale, `terrain.${kind}`))
                .join(", ");
              const unitActionLabels = occupyingUnit
                ? [
                    movedUnitIds.includes(occupyingUnit.id)
                      ? translate(locale, "status.moved")
                      : null,
                    attackedUnitIds.includes(occupyingUnit.id)
                      ? translate(locale, "status.attacked")
                      : null
                  ].filter(Boolean)
                : [];
              const label = `${cell.id}, ${terrain}${
                occupyingUnit
                  ? `, ${translate(locale, `side.${occupyingUnit.side}`)} ${translate(
                      locale,
                      `unit.${occupyingUnit.kind}`
                    )}${unitActionLabels.length > 0 ? `, ${unitActionLabels.join(", ")}` : ""}`
                  : ""
              }${
                cell.id === selectedRetreatDestination
                  ? `, ${translate(locale, "retreat.confirm")}`
                  : retreatDestinations.includes(cell.id)
                    ? `, ${translate(locale, "retreat.choose")}`
                    : cell.id === pursuitDestination
                      ? `, ${translate(locale, "pursuit.destination", { hex: cell.id })}`
                      : pursuitCandidate
                        ? `, ${translate(locale, "pursuit.choose")}`
                        : ""
              }${cell.victory ? `, ${translate(locale, "terrain.objective")}` : ""}${
                cell.id === guidedHexId ? `, ${translate(locale, "onboarding.suggestedHex")}` : ""
              }`;

              return (
                <polygon
                  key={cell.id}
                  className={classes}
                  points={hexPolygonPoints(cell.center)}
                  role="button"
                  tabIndex={0}
                  data-hex-id={cell.id}
                  data-guided={cell.id === guidedHexId || undefined}
                  aria-label={label}
                  aria-pressed={
                    cell.id === inspectedHexId ||
                    touchDestination ||
                    cell.id === selectedRetreatDestination ||
                    occupyingUnit?.id === selectedPursuitUnitId
                  }
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      activateHex(cell.id);
                    }
                  }}
                />
              );
            })}
          </g>

          {previewPath && <MovePreview path={previewPath} />}
          {unitMoveAnimations && [...unitMoveAnimations].map(([unitId, animation]) =>
            animation.keepPreview ? (
              <MovePreview key={unitId} path={animation.path} showDestinationBorder />
            ) : null
          )}

          {renderedLines.map(({ lineOfSight, points }, index) =>
            points ? (
              <polyline
                key={`${index}-${points}`}
                className={`los-line ${lineOfSight.visible ? "is-clear" : "is-blocked"}`}
                points={points}
                pointerEvents="none"
              />
            ) : null
          )}

          <g
            key={unitLayerKey}
            className={unitLayerKey === undefined ? "unit-layer" : "unit-layer is-animated"}
          >
            {displayedUnits.map((unit) => (
              <Counter
                key={unit.id}
                locale={locale}
                unit={unit}
                moved={movedUnitIds.includes(unit.id)}
                attacked={attackedUnitIds.includes(unit.id)}
                selected={
                  selectedUnitIds.includes(unit.id) ||
                  unit.id === targetUnit?.id ||
                  unit.id === selectedPursuitUnitId
                }
                selectionIndex={
                  selectedUnitIds.includes(unit.id)
                    ? selectedUnitIds.indexOf(unit.id)
                    : undefined
                }
                retreating={unit.hexId === retreatOrigin}
                pursuitCandidate={pursuitUnitIds.includes(unit.id)}
                pursuitSelected={unit.id === selectedPursuitUnitId}
                attackImpact={unit.id === impactDefender?.id ? attackImpact : null}
                moveAnimation={unitMoveAnimations?.get(unit.id)}
                active={unit.side === activeSide}
                landscape={landscape}
              />
            ))}
          </g>
          {guidedCell && (
            <g className="guided-hex" aria-hidden="true" pointerEvents="none">
              <polygon points={hexPolygonPoints(guidedCell.center)} />
              <polygon points={hexPolygonPoints(guidedCell.center)} />
            </g>
          )}
          <g aria-hidden="true" pointerEvents="none">
            {OBJECTIVE_CELLS.map((cell) => (
              <path
                key={cell.id}
                className="objective-marker"
                transform={`translate(${cell.center.x} ${cell.center.y}) rotate(${landscape ? -90 : 0}) translate(0 75)`}
                d="M-20 15V-15H22L14-6L22 3H-14V15Z"
              />
            ))}
          </g>
        </g>
      </svg>

      <div className="zoom-controls" aria-label={translate(locale, "board.label")}>
        <button type="button" onClick={() => setZoom(1.35)} aria-label={translate(locale, "board.zoomIn")}>
          +
        </button>
        <button type="button" onClick={() => setZoom(1 / 1.35)} aria-label={translate(locale, "board.zoomOut")}>
          −
        </button>
        <button type="button" onClick={() => setCamera(fullCamera)} aria-label={translate(locale, "board.fit")}>
          ⤢
        </button>
      </div>
      <p className={`board-hint${touchPreview ? " is-confirming-move" : ""}`} aria-live="polite">
        {touchPreview ? translate(locale, "board.confirmMove") : helpText ?? translate(locale, "board.help")}
      </p>
    </section>
  );
}
