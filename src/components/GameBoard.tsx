import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject
} from "react";
import {
  MAP_HEIGHT,
  MAP_WIDTH,
  getNeighborIds,
  hexPolygonPoints
} from "../game/hex";
import { BOARD_BY_ID, BOARD_CELLS, OBJECTIVE_CELLS } from "../game/scenario";
import type {
  HexId,
  LineOfSightResult,
  Locale,
  Unit
} from "../game/types";
import { translate } from "../i18n";
import { AttackImpact, useAttackAnimationCompletion, type AttackImpactState } from "./AttackImpact";
import { ObjectiveFlag } from "./ObjectiveFlag";
import { UnitGlyph } from "./UnitGlyph";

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

export type MapLocation = { hexId: HexId } & (
  { source: "objective" } | { source: "dispatch"; entryId: number }
);

interface GameBoardProps {
  boardRef?: RefObject<SVGSVGElement | null>;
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
  mapLocation?: MapLocation;
  onClearMapLocation?: () => void;
  legalMoves?: ReadonlySet<HexId>;
  deployment?: {
    openHexes: ReadonlySet<HexId>;
    editableHexes: ReadonlySet<HexId>;
    previewHex: HexId | null;
    lastHex: HexId | null;
  };
  legalMovePaths?: ReadonlyMap<HexId, readonly HexId[]>;
  getMoveStopReasons?: (path: readonly HexId[]) => readonly string[];
  lineOfSights: LineOfSightResult[];
  retreatOrigin: HexId | null;
  retreatDestinations: HexId[];
  selectedRetreatDestination: HexId | null;
  pursuitDestination: HexId | null;
  pursuitUnitIds: string[];
  selectedPursuitUnitId: string | null;
  helpText?: string;
  onHexActivate: (id: HexId, keepMovePreview?: boolean, keyboard?: boolean) => void;
}

const LANDSCAPE_BOARD_QUERY =
  "(hover: hover) and (pointer: fine) and (min-width: 700px), " +
  "(orientation: landscape) and (min-width: 440px), " +
  "(max-width: 400px) and (max-height: 620px)";
const TAP_DISTANCE = 5;
const COUNTER_SCALE = 1.42;
const COUNTER_STEP_DURATION = 190;
const NO_SIGHT_LINES: LineOfSightResult[] = [];
const KEY_DIRECTIONS: Record<string, Point | undefined> = {
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 }
};

function counterTransform({ x, y }: Point): string {
  const scaledCenter = 42 * COUNTER_SCALE;
  return `matrix(${COUNTER_SCALE}, 0, 0, ${COUNTER_SCALE}, ${x - scaledCenter}, ${y - scaledCenter})`;
}

function pointerHexId(target: EventTarget): HexId | null {
  const hit = (target as Element).closest?.(".hex-hit");
  const id = hit?.getAttribute("data-hex-id") as HexId | null | undefined;
  return id && BOARD_BY_ID.has(id) ? id : null;
}

function MovePreview({ path, landscape, forcedStop = false, committed = false }: {
  path: readonly HexId[];
  landscape: boolean;
  forcedStop?: boolean;
  committed?: boolean;
}) {
  const centers = path.map((id) => BOARD_BY_ID.get(id)!.center);
  const points = centers.map(({ x, y }) => `${x},${y}`).join(" ");
  const destination = centers.at(-1)!;
  const approach = centers.at(-2);

  return (
    <g className="move-preview" data-committed={committed || undefined} aria-hidden="true" pointerEvents="none">
      <polygon className="move-preview__border" points={hexPolygonPoints(destination)} />
      <polyline className="move-preview__outline" points={points} />
      <polyline className="move-preview__line" points={points} />
      {centers.slice(1, -1).map(({ x, y }) => (
        <circle key={`${x},${y}`} className="move-preview__waypoint" cx={x} cy={y} r="8" />
      ))}
      {approach && <OrderArrow from={approach} to={destination} progress={0.68} />}
      <g transform={`translate(${destination.x} ${destination.y}) rotate(${landscape ? -90 : 0})`}>
        {forcedStop ? (
          <path className="move-preview__destination" d="M-13-29H13L29-13V13L13 29H-13L-29 13V-13Z" />
        ) : (
          <circle className="move-preview__destination" r="29" />
        )}
        <text className="move-preview__distance" textAnchor="middle" y="9">{path.length - 1}</text>
      </g>
    </g>
  );
}

function OrderArrow({ from, to, progress = 0.54 }: {
  from: Point;
  to: Point;
  progress?: number;
}) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const angle = Math.atan2(dy, dx) * 180 / Math.PI;
  return (
    <path
      className="board-order__arrow"
      d="M-9-8 10 0-9 8Z"
      transform={`translate(${from.x + dx * progress} ${from.y + dy * progress}) rotate(${angle})`}
    />
  );
}

function DecisionRoute({ from, to, kind }: {
  from: HexId;
  to: HexId;
  kind: "retreat" | "pursuit";
}) {
  const origin = BOARD_BY_ID.get(from)?.center;
  const destination = BOARD_BY_ID.get(to)?.center;
  if (!origin || !destination) return null;
  const points = `${origin.x},${origin.y} ${destination.x},${destination.y}`;
  return (
    <g className={`los-line decision-route decision-route--${kind}`} aria-hidden="true" pointerEvents="none">
      <polyline className="los-line__casing" points={points} />
      <polyline className="los-line__signal" points={points} />
      <OrderArrow from={origin} to={destination} />
      <circle className="decision-route__end" cx={destination.x} cy={destination.y} r="12" />
    </g>
  );
}

function prefersLandscapeBoard(query: string): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia(query).matches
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

// A fitted SVG may have blank space along either axis.
function cameraViewport(rect: DOMRect, camera: Camera) {
  const scale = Math.min(rect.width / camera.width, rect.height / camera.height);
  const width = camera.width * scale;
  const height = camera.height * scale;
  return {
    left: rect.left + (rect.width - width) / 2,
    top: rect.top + (rect.height - height) / 2,
    width,
    height
  };
}

function cameraPoint({ x, y }: Point, landscape: boolean): Point {
  return landscape ? { x: MAP_HEIGHT - y, y: x } : { x, y };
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

function Counter({
  locale,
  unit,
  moved,
  attacked,
  selected,
  targeted,
  active,
  selectionIndex,
  retreating,
  pursuitCandidate,
  pursuitSelected,
  attackImpact,
  moveAnimation,
  landscape,
  finishId
}: {
  locale: Locale;
  unit: Unit;
  moved: boolean;
  attacked: boolean;
  selected: boolean;
  targeted: boolean;
  active: boolean;
  selectionIndex?: number;
  retreating: boolean;
  pursuitCandidate: boolean;
  pursuitSelected: boolean;
  attackImpact: AttackImpactState | null;
  moveAnimation?: CounterMoveAnimation;
  landscape: boolean;
  finishId: string;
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
        targeted ? "is-targeted" : "",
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
        <rect className="counter__shadow" x="2" y="7" width="81" height="79" rx="7" />
        <rect className="counter__body" x="2" y="2" width="78" height="78" rx="6" />
        <rect x="6" y="6" width="70" height="70" rx="4" fill={`url(#${finishId})`} />
        <path className="counter__bevel" d="M7 57V11a4 4 0 0 1 4-4h60a4 4 0 0 1 4 4v46" />
        <path className="counter__ground" d="M13 56h5m5 0h35m5 0h7" />
        <path className="counter__band" d="M5 61h72v13a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3z" />
        <path className="counter__dividers" d="M28 65v8m24-8v8" />
        <UnitGlyph kind={unit.kind} />
        {unit.kind === "grenadier" && <text className="counter__badge" x="62" y="20">G</text>}
        {(unit.kind === "lightInfantry" || unit.kind === "lightCavalry") && (
          <text className="counter__badge counter__badge--light" x="62" y="20">L</text>
        )}
        {unit.side === "prussian" ? (
          <circle className="counter__faction-mark" cx="27" cy="14" r="3.8" />
        ) : (
          <path className="counter__faction-mark" d="m27 9 5 5-5 5-5-5z" />
        )}
        <text className="counter__defense" x="11" y="20">{unit.stats.defense}</text>
        <text className="counter__stat" x="17" y="74" textAnchor="middle">{unit.stats.attack}</text>
        <text className="counter__stat" x="40" y="74" textAnchor="middle">{unit.stats.range}</text>
        <text className="counter__stat" x="64" y="74" textAnchor="middle">{unit.stats.movement}</text>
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
          effective={attackImpact.effective}
          rotation={landscapeRotation}
          onComplete={attackImpact.onComplete}
        />
      )}
    </g>
  );
}

export function GameBoard({
  boardRef,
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
  mapLocation,
  onClearMapLocation,
  legalMoves,
  deployment,
  legalMovePaths,
  getMoveStopReasons,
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
  const [landscape, setLandscape] = useState(() => prefersLandscapeBoard(LANDSCAPE_BOARD_QUERY));
  const [camera, setCamera] = useState<Camera>(() =>
    getFullCamera(landscape)
  );
  const [hoveredHexId, setHoveredHexId] = useState<HexId | null>(null);
  const [focusedHexId, setFocusedHexId] = useState<HexId | null>(null);
  const [lastFocusedHex, setLastFocusedHex] = useState<HexId | null>(null);
  const [tappedMovePath, setTappedMovePath] = useState<readonly HexId[] | null>(null);
  const localSvgRef = useRef<SVGSVGElement>(null);
  const svgRef = boardRef ?? localSvgRef;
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
  const locatedCell = mapLocation ? BOARD_BY_ID.get(mapLocation.hexId) : undefined;
  const dispatchCell = mapLocation?.source === "dispatch" ? locatedCell : undefined;
  const lastDeploymentCell = deployment?.lastHex ? BOARD_BY_ID.get(deployment.lastHex) : undefined;
  const keyboardHex = deployment
    ? legalMoves?.values().next().value ?? deployment.editableHexes.values().next().value
    : locatedCell?.id ?? lastFocusedHex ?? guidedHexId ??
      units.find((unit) => unit.side === activeSide && unit.hexId)?.hexId ?? BOARD_CELLS[0]?.id;

  useEffect(() => {
    if (!guidedCell) return;
    const center = cameraPoint(guidedCell.center, landscape);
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

  useLayoutEffect(() => {
    if (!locatedCell) return;
    const center = cameraPoint(locatedCell.center, landscape);
    const full = getFullCamera(landscape);
    setTappedMovePath(null);
    setHoveredHexId(null);
    setCamera((current) => {
      const width = Math.min(current.width, full.width * 0.6);
      const height = width * full.height / full.width;
      return clampCamera({
        x: center.x - width / 2,
        y: center.y - height / 2,
        width,
        height
      }, landscape);
    });
  }, [mapLocation, locatedCell, landscape]);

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
      const width = clampCamera({ ...current, width: current.width / factor }, landscape).width;
      const height = current.height * width / current.width;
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

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const zoomWithWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) return;
      const viewport = cameraViewport(svg.getBoundingClientRect(), camera);
      if (viewport.width === 0 || viewport.height === 0) return;
      event.preventDefault();
      setHoveredHexId(null);
      setZoom(Math.exp(-event.deltaY * 0.001), {
        x: Math.min(1, Math.max(0, (event.clientX - viewport.left) / viewport.width)),
        y: Math.min(1, Math.max(0, (event.clientY - viewport.top) / viewport.height))
      });
    };
    svg.addEventListener("wheel", zoomWithWheel, { passive: false });
    return () => svg.removeEventListener("wheel", zoomWithWheel);
  }, [camera, setZoom, svgRef]);

  function moveKeyboardFocus(id: HexId, direction: Point) {
    const cell = BOARD_BY_ID.get(id);
    if (!cell) return;
    const origin = cameraPoint(cell.center, landscape);
    let nextId: HexId | null = null;
    let bestAlignment = 0;
    for (const neighborId of getNeighborIds(cell, BOARD_BY_ID)) {
      const center = cameraPoint(BOARD_BY_ID.get(neighborId)!.center, landscape);
      const x = center.x - origin.x;
      const y = center.y - origin.y;
      const alignment = (x * direction.x + y * direction.y) / Math.hypot(x, y);
      if (alignment > bestAlignment) {
        bestAlignment = alignment;
        nextId = neighborId;
      }
    }
    if (nextId) svgRef.current?.querySelector<SVGPolygonElement>(`[data-hex-id="${nextId}"]`)?.focus();
  }

  function eventPoint(event: ReactPointerEvent<SVGSVGElement>): Point {
    return { x: event.clientX, y: event.clientY };
  }

  function onPointerDown(event: ReactPointerEvent<SVGSVGElement>) {
    if (event.button !== 0) return;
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
      const viewport = cameraViewport(rect, dragStart.current.camera);
      const dx = activePointers[0].x - dragStart.current.pointer.x;
      const dy = activePointers[0].y - dragStart.current.pointer.y;
      if (Math.hypot(dx, dy) > TAP_DISTANCE) {
        pressedLocation.current = null;
      }
      if (event.pointerType === "touch" && pressedLocation.current) return;

      setCamera(
        clampCamera({
          ...dragStart.current.camera,
          x: dragStart.current.camera.x - (dx / viewport.width) * dragStart.current.camera.width,
          y: dragStart.current.camera.y - (dy / viewport.height) * dragStart.current.camera.height
        }, landscape)
      );
    } else if (activePointers.length === 2 && pinchStart.current) {
      const viewport = cameraViewport(rect, pinchStart.current.camera);
      const currentDistance = distance(activePointers[0], activePointers[1]);
      const currentMidpoint = midpoint(activePointers[0], activePointers[1]);
      const scale = currentDistance / Math.max(1, pinchStart.current.distance);
      const startCamera = pinchStart.current.camera;
      const width = clampCamera({ ...startCamera, width: startCamera.width / scale }, landscape).width;
      const height = startCamera.height * width / startCamera.width;
      const startRectX = (pinchStart.current.midpoint.x - viewport.left) / viewport.width;
      const startRectY = (pinchStart.current.midpoint.y - viewport.top) / viewport.height;
      const currentRectX = (currentMidpoint.x - viewport.left) / viewport.width;
      const currentRectY = (currentMidpoint.y - viewport.top) / viewport.height;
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

  function activateHex(hexId: HexId, touch = false, keyboard = false) {
    const path = touch ? legalMovePaths?.get(hexId) : undefined;
    if (path && path !== touchPreview) {
      setTappedMovePath(path);
      return;
    }
    setTappedMovePath(null);
    onHexActivate(hexId, path !== undefined, keyboard);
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

  const firedLines = attackImpact?.phase === "impact" && !retreatOrigin && !pursuitDestination
    ? attackImpact.lines
    : NO_SIGHT_LINES;
  const pursuitOrigin = units.find(({ id }) => id === selectedPursuitUnitId)?.hexId;
  const legalDestinations = legalMovePaths ?? legalMoves;
  const previewHexId = hoveredHexId ?? focusedHexId;
  const previewPath = touchPreview ?? (previewHexId && legalMovePaths?.get(previewHexId));
  const routeStopReasons = previewPath ? getMoveStopReasons?.(previewPath) ?? [] : [];
  const routeUnit = previewPath ? units.find((unit) => unit.hexId === previewPath[0]) : undefined;
  const routeDistance = previewPath ? previewPath.length - 1 : 0;
  const previewEnd = previewPath && BOARD_BY_ID.get(previewPath[routeDistance])?.center;
  const routeSlipAtTop = previewEnd && (landscape ? previewEnd.x : previewEnd.y) > camera.y + camera.height * 0.7;

  const fullCamera = getFullCamera(landscape);
  const counterFinishId = useId();
  const blockerPatternId = useId();
  const keyboardHelpId = useId();
  const boardTransform = landscape
    ? `translate(${MAP_HEIGHT} 0) rotate(90)`
    : undefined;

  return (
    <section
      className={`board-frame ${landscape ? "is-landscape" : "is-portrait"}`}
      data-board-orientation={landscape ? "landscape" : "portrait"}
      data-route-side={routeUnit?.side ?? activeSide}
      data-deployment={Boolean(deployment) || undefined}
      aria-label={translate(locale, "board.label")}
    >
      <span className="visually-hidden" id={keyboardHelpId}>{translate(locale, "board.keyboard")}</span>
      <svg
        ref={svgRef}
        className="game-board"
        viewBox={`${camera.x} ${camera.y} ${camera.width} ${camera.height}`}
        preserveAspectRatio="xMidYMid meet"
        role="application"
        tabIndex={-1}
        aria-label={translate(locale, "board.label")}
        aria-describedby={keyboardHelpId}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget || !keyboardHex || !KEY_DIRECTIONS[event.key]) return;
          event.preventDefault();
          svgRef.current?.querySelector<SVGPolygonElement>(`[data-hex-id="${keyboardHex}"]`)?.focus();
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerLeave={() => setHoveredHexId(null)}
        onPointerUp={onPointerUp}
        onPointerCancel={(event) => onPointerUp(event, false)}
      >
        <defs>
          <linearGradient id={counterFinishId} x2="0" y2="1">
            <stop stopColor="oklch(0.98 0.028 88)" stopOpacity=".54" />
            <stop offset=".52" stopColor="oklch(0.98 0.028 88)" stopOpacity=".09" />
            <stop offset="1" stopColor="oklch(0.26 0.04 80)" stopOpacity=".24" />
          </linearGradient>
          <pattern id={blockerPatternId} width="16" height="16" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
            <rect className="hex-blocker__wash" width="16" height="16" />
            <path className="hex-blocker__hatch" d="M0 0v16" />
          </pattern>
        </defs>
        <g className="board-orientation" transform={boardTransform}>
          <rect
            className="game-board__mount"
            width={MAP_WIDTH}
            height={MAP_HEIGHT}
            aria-hidden="true"
            pointerEvents="none"
          />
          <image
            className="game-board__map"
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
              const movePath = legalMovePaths?.get(cell.id);
              const deploymentOpen = deployment?.openHexes.has(cell.id);
              const deploymentEditable = deployment?.editableHexes.has(cell.id);
              const deploymentLegal = Boolean(deployment && legalMoves?.has(cell.id));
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
              const unitStateLabels = occupyingUnit
                ? [
                    occupyingUnit.status === "disordered"
                      ? translate(locale, "status.disordered")
                      : null,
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
                    )}${unitStateLabels.length > 0 ? `, ${unitStateLabels.join(", ")}` : ""}`
                  : ""
              }${
                cell.id === selectedRetreatDestination
                  ? `, ${translate(locale, "retreat.selected")}`
                  : retreatDestinations.includes(cell.id)
                    ? `, ${translate(locale, "retreat.choose")}`
                    : cell.id === pursuitDestination
                      ? `, ${translate(locale, "pursuit.destination", { hex: cell.id })}`
                      : pursuitCandidate
                        ? `, ${translate(locale, "pursuit.choose")}`
                        : ""
              }${movePath ? `, ${translate(locale, "board.moveDistance", { count: movePath.length - 1 })}` : ""}${
                cell.victory ? `, ${translate(locale, "terrain.objective")}` : ""
              }${
                cell.id === guidedHexId ? `, ${translate(locale, "onboarding.suggestedHex")}` : ""
              }${deploymentLegal
                ? `, ${translate(locale, "setup.placeAt", { hex: cell.id })}`
                : deploymentEditable ? `, ${translate(locale, "setup.reselectUnit")}` : ""
              }`;

              return (
                <polygon
                  key={cell.id}
                  className={classes}
                  points={hexPolygonPoints(cell.center)}
                  style={blockerSet.has(cell.id) ? { fill: `url(#${blockerPatternId})` } : undefined}
                  role="button"
                  tabIndex={cell.id === (deployment && focusedHexId ? focusedHexId : keyboardHex) ? 0 : -1}
                  data-hex-id={cell.id}
                  data-guided={cell.id === guidedHexId || undefined}
                  data-deployment-open={deploymentOpen || undefined}
                  data-deployment-editable={deploymentEditable || undefined}
                  data-deployment-preview={(deployment?.previewHex === cell.id && deploymentLegal) || undefined}
                  aria-label={label}
                  aria-pressed={
                    cell.id === inspectedHexId ||
                    touchDestination ||
                    cell.id === selectedRetreatDestination ||
                    occupyingUnit?.id === selectedPursuitUnitId
                  }
                  onFocus={(event) => {
                    if (event.currentTarget.matches(":focus-visible")) {
                      setHoveredHexId(null);
                      setFocusedHexId(cell.id);
                      setLastFocusedHex(cell.id);
                      const center = cameraPoint(cell.center, landscape);
                      setCamera((current) => {
                        const inset = 96;
                        if (
                          center.x >= current.x + inset && center.x <= current.x + current.width - inset &&
                          center.y >= current.y + inset && center.y <= current.y + current.height - inset
                        ) return current;
                        return clampCamera({
                          ...current,
                          x: center.x - current.width / 2,
                          y: center.y - current.height / 2
                        }, landscape);
                      });
                    }
                  }}
                  onBlur={() => setFocusedHexId(null)}
                  onKeyDown={(event) => {
                    const direction = KEY_DIRECTIONS[event.key];
                    if (direction) {
                      event.preventDefault();
                      moveKeyboardFocus(cell.id, direction);
                    }
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      activateHex(cell.id, false, true);
                    }
                  }}
                />
              );
            })}
          </g>

          {deployment && (
            <g className="deployment-map-marks" aria-hidden="true" pointerEvents="none">
              {BOARD_CELLS.filter((cell) => deployment.openHexes.has(cell.id)).map(({ id, center }) => {
                const available = legalMoves?.has(id);
                return (
                  <path
                    key={id}
                    data-available={available || undefined}
                    data-preview={available && (id === deployment.previewHex || id === previewHexId) || undefined}
                    transform={`translate(${center.x} ${center.y})`}
                    d={available ? "M0-20 20 0 0 20-20 0ZM0-7 7 0 0 7-7 0Z" : "M-6-19 0-25 6-19M19-6 25 0 19 6M6 19 0 25-6 19M-19 6-25 0-19-6"}
                  />
                );
              })}
              {lastDeploymentCell && (
                <polygon data-deployment-last={lastDeploymentCell.id} points={hexPolygonPoints(lastDeploymentCell.center)} />
              )}
            </g>
          )}
          {!deployment && legalDestinations && legalDestinations.size > 0 && (
            <g className="move-destinations" data-preview={Boolean(previewPath) || undefined} aria-hidden="true" pointerEvents="none">
              {BOARD_CELLS.filter((cell) => legalDestinations.has(cell.id) && cell.id !== previewPath?.at(-1)).map(({ id, center }) => (
                <path key={id} transform={`translate(${center.x} ${center.y})`} d="M0-17 17 0 0 17-17 0ZM0-5 5 0 0 5-5 0Z" />
              ))}
            </g>
          )}

          {previewPath && <MovePreview path={previewPath} landscape={landscape} forcedStop={routeStopReasons.length > 0} />}
          {unitMoveAnimations && [...unitMoveAnimations].map(([unitId, animation]) =>
            animation.keepPreview ? (
              <MovePreview key={unitId} path={animation.path} landscape={landscape} committed />
            ) : null
          )}

          {(firedLines.length > 0 ? firedLines : lineOfSights).map((sight, index) => {
            const centers = sight.chosenPath
              .map((id) => BOARD_BY_ID.get(id)?.center)
              .filter((point): point is Point => point !== undefined);
            const approach = centers.at(-2);
            const destination = centers.at(-1);
            if (!approach || !destination) return null;
            const points = centers.map(({ x, y }) => `${x},${y}`).join(" ");
            const fired = firedLines.length > 0;
            return (
              <g
                key={`${index}-${points}`}
                className={[
                  "los-line",
                  sight.visible ? "is-clear" : "is-blocked",
                  index > 0 ? "is-support" : "",
                  fired ? "is-fired" : "",
                  fired && !attackImpact?.effective ? "is-ineffective" : ""
                ].filter(Boolean).join(" ")}
                aria-hidden="true"
                pointerEvents="none"
              >
                <polyline className="los-line__casing" points={points} />
                <polyline className="los-line__signal" points={points} />
                {sight.visible && <OrderArrow from={approach} to={destination} />}
              </g>
            );
          })}
          {retreatOrigin && selectedRetreatDestination && (
            <DecisionRoute from={retreatOrigin} to={selectedRetreatDestination} kind="retreat" />
          )}
          {pursuitOrigin && pursuitDestination && (
            <DecisionRoute from={pursuitOrigin} to={pursuitDestination} kind="pursuit" />
          )}

          {locatedCell && mapLocation?.source === "objective" && (
            <g className="objective-location" aria-hidden="true" pointerEvents="none">
              <polygon points={hexPolygonPoints(locatedCell.center)} />
              <polygon points={hexPolygonPoints(locatedCell.center)} />
            </g>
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
                  unit.id === selectedPursuitUnitId
                }
                targeted={unit.id === targetUnit?.id}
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
                finishId={counterFinishId}
              />
            ))}
          </g>
          {guidedCell && (
            <g className="guided-hex" aria-hidden="true" pointerEvents="none">
              <polygon points={hexPolygonPoints(guidedCell.center)} />
              <polygon points={hexPolygonPoints(guidedCell.center)} />
            </g>
          )}
          {dispatchCell && (
            <g
              className="dispatch-location"
              data-dispatch-hex={dispatchCell.id}
              transform={`translate(${dispatchCell.center.x} ${dispatchCell.center.y}) rotate(${landscape ? -90 : 0})`}
              aria-hidden="true"
              pointerEvents="none"
            >
              <path d="M-72-52v-20h20m104 0h20v20m0 104v20H52m-104 0h-20V52" />
            </g>
          )}
          <g aria-hidden="true" pointerEvents="none">
            {OBJECTIVE_CELLS.map((cell) => (
              <g
                key={cell.id}
                className="objective-marker"
                data-objective-hex={cell.id}
                transform={`translate(${cell.center.x} ${cell.center.y}) rotate(${landscape ? -90 : 0}) translate(0 75)`}
              >
                <ObjectiveFlag unit={units.find((unit) => unit.hexId === cell.id)} />
              </g>
            ))}
          </g>
        </g>
      </svg>

      {dispatchCell && (
        <div className="dispatch-map-label">
          <span role="status">{translate(locale, "dispatch.map", { hex: dispatchCell.id })}</span>
          <button
            type="button"
            aria-label={translate(locale, "dispatch.clearMap")}
            onClick={() => {
              onClearMapLocation?.();
              svgRef.current?.focus({ preventScroll: true });
            }}
          >
            ×
          </button>
        </div>
      )}
      <div className="zoom-controls" role="group" aria-label={translate(locale, "board.zoom")}>
        <button type="button" onClick={() => setZoom(1.35)} aria-label={translate(locale, "board.zoomIn")} title={translate(locale, "board.zoomIn")}>
          +
        </button>
        <button type="button" onClick={() => setZoom(1 / 1.35)} aria-label={translate(locale, "board.zoomOut")} title={translate(locale, "board.zoomOut")}>
          −
        </button>
        <button type="button" onClick={() => setCamera(fullCamera)} aria-label={translate(locale, "board.fit")} title={translate(locale, "board.fit")}>
          ⤢
        </button>
      </div>
      {previewPath && routeUnit ? (
        <div
          className="route-slip"
          data-edge={routeSlipAtTop ? "top" : "bottom"}
          aria-live={touchPreview || focusedHexId ? "polite" : "off"}
        >
          <span
            className="route-slip__distance"
            role="img"
            aria-label={translate(locale, "board.moveAllowance", { count: routeDistance, total: routeUnit.stats.movement })}
          >
            {routeDistance}<i>/{routeUnit.stats.movement}</i>
          </span>
          <div className="route-slip__copy">
            <strong>{translate(locale, "board.route", { from: previewPath[0], to: previewPath.at(-1)! })}</strong>
            <span>
              {routeStopReasons.length > 0
                ? translate(locale, "board.stopReason", {
                    reasons: routeStopReasons.map((reason) => translate(locale, `terrain.${reason}`)).join(locale === "en" ? ", " : "、")
                  })
                : translate(locale, "board.moveDistance", { count: routeDistance })}
              {touchPreview && ` · ${translate(locale, "board.confirmMove")}`}
            </span>
          </div>
        </div>
      ) : (
        <p className="board-hint">{helpText ?? translate(locale, "board.help")}</p>
      )}
    </section>
  );
}
