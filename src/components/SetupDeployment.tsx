import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  createDeploymentState,
  deploymentComplete,
  deploymentPlacementsRemaining,
  getDeploymentLegalHexes,
  isDeploymentSelectable,
  placeDeploymentUnit,
  undoDeployment,
  type ManualSetupMode
} from "../game/setup";
import type { HexId, Locale, Unit } from "../game/types";
import { translate } from "../i18n";
import { GameBoard } from "./GameBoard";
import { UnitGlyph } from "./UnitGlyph";

interface SetupDeploymentProps {
  locale: Locale;
  mode: ManualSetupMode;
  onLocaleToggle: () => void;
  onBack: () => void;
  onStart: (units: Unit[]) => void;
}

const SIDES = ["austrian", "prussian"] as const;
const STATS = [
  ["attack", "attack"],
  ["range", "range"],
  ["move", "movement"],
  ["defense", "defense"]
] as const;

export function SetupDeployment({ locale, mode, onLocaleToggle, onBack, onStart }: SetupDeploymentProps) {
  const [deployment, setDeployment] = useState(() => createDeploymentState(mode));
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);
  const [lastHex, setLastHex] = useState<HexId | null>(null);
  const [error, setError] = useState<{ hex: HexId; occupied: boolean } | null>(null);
  const [previewHex, setPreviewHex] = useState<HexId | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const roster = useRef<HTMLDivElement>(null);
  const destinations = useRef<HTMLDivElement>(null);
  const start = useRef<HTMLButtonElement>(null);
  const focusNext = useRef<"destination" | "showDestination" | "action" | null>(null);

  const selectable = useMemo(
    () => deployment.units.filter((unit) => isDeploymentSelectable(deployment, unit)),
    [deployment]
  );
  const remainingUnits = selectable.filter((unit) => unit.hexId === null);
  const automaticUnits = new Map<Unit["kind"], number>();
  if (mode === "historical") {
    for (const unit of deployment.units) {
      if (unit.side === deployment.activeSide && unit.hexId === null && !isDeploymentSelectable(deployment, unit)) {
        automaticUnits.set(unit.kind, (automaticUnits.get(unit.kind) ?? 0) + 1);
      }
    }
  }
  const selectedUnit = selectable.find((unit) => unit.id === selectedUnitId);
  const legalHexes = useMemo(() => {
    if (!selectedUnit) return new Set<HexId>();
    const slots = getDeploymentLegalHexes(deployment, selectedUnit.id);
    if (selectedUnit.hexId) slots.delete(selectedUnit.hexId);
    return slots;
  }, [deployment, selectedUnit]);
  const openHexes = useMemo(
    () => new Set(selectable.flatMap((unit) =>
      unit.hexId === null ? [...getDeploymentLegalHexes(deployment, unit.id)] : []
    )),
    [deployment, selectable]
  );
  const complete = deploymentComplete(deployment);
  const manualRemaining = deploymentPlacementsRemaining(deployment);
  const activeName = translate(locale, `side.${deployment.activeSide}`);
  const lastPlaced = deployment.units.find((unit) => unit.id === deployment.placementOrder.at(-1));
  const selectedName = selectedUnit && translate(locale, `unit.${selectedUnit.kind}`);
  const order = selectedUnit
    ? legalHexes.size > 0 ? "setup.order.place" : "setup.order.noSlots"
    : complete ? "setup.order.ready" : "setup.order.choose";

  useLayoutEffect(() => title.current?.focus({ preventScroll: true }), []);
  useLayoutEffect(() => {
    if (focusNext.current === "destination") {
      destinations.current?.querySelector<HTMLButtonElement>("[data-deployment-coordinate]")?.focus();
    }
    if (focusNext.current === "showDestination") {
      destinations.current?.scrollIntoView({ block: "nearest" });
    }
    if (focusNext.current === "action") {
      const next = complete ? start.current : roster.current?.querySelector("button");
      next?.focus();
    }
    focusNext.current = null;
  }, [complete, deployment, selectedUnitId]);

  function selectUnit(unitId: string | null, keyboard: boolean) {
    setError(null);
    setPreviewHex(null);
    if (unitId !== selectedUnitId) {
      focusNext.current = keyboard
        ? unitId ? "destination" : "action"
        : unitId ? "showDestination" : null;
    }
    setSelectedUnitId(unitId);
  }

  function activateHex(hex: HexId, _keepPreview = false, keyboard = false) {
    const occupant = deployment.units.find((unit) => unit.hexId === hex);
    if (occupant && isDeploymentSelectable(deployment, occupant)) {
      selectUnit(occupant.id, keyboard);
      return;
    }
    if (!selectedUnit) return;
    if (!legalHexes.has(hex)) {
      setError({ hex, occupied: Boolean(occupant) });
      return;
    }
    const next = placeDeploymentUnit(deployment, selectedUnit.id, hex);
    if (next === deployment) return;
    if (keyboard) focusNext.current = "action";
    setDeployment(next);
    setLastHex(hex);
    setSelectedUnitId(null);
    setPreviewHex(null);
    setError(null);
  }

  return (
    <div className="setup-deployment-view">
      <header className="setup-dialog__header setup-deployment-view__header">
        <div>
          <span>{translate(locale, "setup.eyebrow")}</span>
          <h2 id="setup-title" ref={title} tabIndex={-1}>{translate(locale, `setup.mode.${mode}`)}</h2>
        </div>
        <div className="setup-dialog__header-actions">
          <button type="button" aria-label={translate(locale, "app.localeLabel")} onClick={onLocaleToggle}>
            {translate(locale, "app.locale")}
          </button>
          <button type="button" onClick={onBack}>{translate(locale, "setup.back")}</button>
        </div>
      </header>

      <section className="setup-deployment-status">
        <ol className="setup-deployment-ledger" aria-label={translate(locale, "setup.progress")}>
          {SIDES.map((side) => {
            const army = deployment.units.filter((unit) => unit.side === side);
            const placed = army.filter((unit) => unit.hexId !== null).length;
            return (
              <li key={side} data-side={side} aria-current={!complete && side === deployment.activeSide ? "step" : undefined}>
                <span className="setup-deployment-ledger__mark" aria-hidden="true" data-complete={placed === army.length}>
                  {placed === army.length ? "✓" : "◆"}
                </span>
                <span className="setup-deployment-ledger__name">{translate(locale, `side.${side}`)}</span>
                <b>{placed}<small>/{army.length}</small></b>
                <span className="setup-deployment-ledger__ticks" aria-hidden="true">
                  {army.map((unit, index) => <i key={unit.id} data-filled={index < placed} />)}
                </span>
              </li>
            );
          })}
        </ol>
        <div className="setup-deployment-order" data-ready={complete && !selectedUnit} role="status" aria-atomic="true">
          <strong>{translate(locale, order, {
            side: activeName,
            unit: selectedName ?? "",
            id: selectedUnit?.id ?? "",
            count: legalHexes.size
          })}</strong>
          <span data-error={Boolean(error)}>
            {error
              ? translate(locale, error.occupied ? "setup.error.occupied" : "setup.error.slot", { hex: error.hex })
              : translate(locale, selectedUnit
                  ? legalHexes.size ? "setup.order.mapOrList" : "setup.order.clear"
                  : complete ? "setup.order.firstTurn" : `setup.instruction.${mode}`)}
          </span>
        </div>
      </section>

      <div className="setup-workspace" data-mode={mode}>
        <aside
          className="setup-roster"
          data-side={deployment.activeSide}
          data-complete={complete || undefined}
          aria-labelledby="setup-roster-title"
        >
          <div className="setup-roster__art" aria-hidden="true">
            <img
              src={`${import.meta.env.BASE_URL}assets/lobositz-formation.webp`}
              alt=""
              onError={(event) => { event.currentTarget.hidden = true; }}
            />
          </div>
          <div className="setup-roster__heading">
            <h3 id="setup-roster-title">{translate(locale, complete ? "setup.readyShort" : "setup.remaining")}</h3>
            {!complete && <b>{remainingUnits.length}</b>}
          </div>

          <div className="setup-roster__units" ref={roster}>
            {remainingUnits.map((unit) => (
              <button
                key={unit.id}
                type="button"
                data-unit-id={unit.id}
                aria-pressed={selectedUnitId === unit.id}
                aria-labelledby={`setup-name-${unit.id}`}
                aria-describedby={`setup-stats-${unit.id}`}
                onClick={(event) => selectUnit(selectedUnitId === unit.id ? null : unit.id, event.detail === 0)}
              >
                <svg className="setup-roster__glyph" viewBox="8 8 70 58" aria-hidden="true">
                  <UnitGlyph kind={unit.kind} />
                </svg>
                <span className="setup-roster__name" id={`setup-name-${unit.id}`}>
                  <strong>{translate(locale, `unit.${unit.kind}`)}</strong>
                  <small>{unit.id}</small>
                </span>
                <span className="setup-roster__stats" id={`setup-stats-${unit.id}`}>
                  {STATS.map(([label, stat]) => (
                    <span key={stat}>{translate(locale, `stat.${label}`)} {unit.stats[stat]}</span>
                  ))}
                </span>
              </button>
            ))}
          </div>

          {selectedUnit && (
            <div className="setup-roster__destinations" ref={destinations}>
              <div className="setup-roster__destination-label">
                <h4 id="setup-destinations-title">{translate(locale, "setup.destinations")}</h4>
                <button type="button" onClick={(event) => selectUnit(null, event.detail === 0)}>
                  {translate(locale, "setup.clearSelection")}
                </button>
              </div>
              <div className="setup-roster__coordinates" role="group" aria-labelledby="setup-destinations-title">
                {[...legalHexes].map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    data-deployment-coordinate={hex}
                    aria-label={translate(locale, "setup.placeAt", { hex })}
                    onPointerEnter={() => setPreviewHex(hex)}
                    onPointerLeave={() => setPreviewHex(null)}
                    onFocus={() => setPreviewHex(hex)}
                    onBlur={() => setPreviewHex(null)}
                    onClick={(event) => activateHex(hex, false, event.detail === 0)}
                  >
                    {hex}
                  </button>
                ))}
              </div>
            </div>
          )}
          {automaticUnits.size > 0 && (
            <section className="setup-roster__automatic" aria-labelledby="setup-automatic-title">
              <h4 id="setup-automatic-title">{translate(locale, "setup.automatic")}</h4>
              <ul>
                {[...automaticUnits].map(([kind, count]) => (
                  <li key={kind}>
                    <svg viewBox="8 8 70 58" aria-hidden="true"><UnitGlyph kind={kind} /></svg>
                    <span>{translate(locale, `unit.${kind}`)}</span>
                    <b>{count}</b>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </aside>

        <GameBoard
          locale={locale}
          units={deployment.units}
          activeSide={deployment.activeSide}
          movedUnitIds={[]}
          attackedUnitIds={[]}
          selectedUnitIds={selectedUnitId ? [selectedUnitId] : []}
          targetUnitId={null}
          inspectedHexId={selectedUnit?.hexId ?? null}
          legalMoves={legalHexes}
          deployment={{
            openHexes: selectedUnit ? legalHexes : openHexes,
            editableHexes: new Set(selectable.flatMap(({ hexId }) => hexId ? [hexId] : [])),
            previewHex,
            lastHex: lastHex ?? lastPlaced?.hexId ?? null
          }}
          lineOfSights={[]}
          retreatOrigin={null}
          retreatDestinations={[]}
          selectedRetreatDestination={null}
          pursuitDestination={null}
          pursuitUnitIds={[]}
          selectedPursuitUnitId={null}
          helpText={translate(locale, "setup.boardHelp")}
          onHexActivate={activateHex}
        />
      </div>

      <footer className="setup-deployment-actions">
        <button
          type="button"
          disabled={deployment.placementOrder.length === 0}
          onClick={(event) => {
            if (event.detail === 0 && deployment.placementOrder.length === 1) focusNext.current = "action";
            setDeployment(undoDeployment(deployment));
            setSelectedUnitId(null);
            setPreviewHex(null);
            setLastHex(null);
            setError(null);
          }}
        >
          <span aria-hidden="true">↶</span> {translate(locale, "setup.undo")}
        </button>
        <span>{!complete && translate(locale, "setup.incomplete", { remaining: manualRemaining })}</span>
        <button type="button" ref={start} disabled={!complete} onClick={() => onStart(deployment.units)}>
          {translate(locale, "setup.startGame")} <span aria-hidden="true">→</span>
        </button>
      </footer>
    </div>
  );
}
