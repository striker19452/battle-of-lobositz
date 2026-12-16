import { getPrussianObjectiveCount, getUnitAt } from "../game/rules";
import { OBJECTIVE_CELLS } from "../game/scenario";
import type { GameState, HexId, Locale } from "../game/types";
import { translate } from "../i18n";
import { ObjectiveFlag } from "./ObjectiveFlag";

export function ObjectiveBriefing({ locale, state, locatedHex, onLocate }: {
  locale: Locale;
  state: GameState;
  locatedHex: HexId | undefined;
  onLocate: (id: HexId) => void;
}) {
  const count = getPrussianObjectiveCount(state.units);

  return (
    <section className="objective-briefing" aria-labelledby="objective-briefing-title">
      <header className="objective-briefing__heading">
        <img
          src={`${import.meta.env.BASE_URL}assets/lobositz-town.webp`}
          alt=""
          width="804"
          height="268"
        />
        <div>
          <h3 id="objective-briefing-title">{translate(locale, "objective.title")}</h3>
          <span aria-live="polite">
            {translate(locale, "objective.progress", { count, total: OBJECTIVE_CELLS.length })}
          </span>
        </div>
      </header>
      <div className="objective-briefing__positions">
        {OBJECTIVE_CELLS.map(({ id }) => {
          const unit = getUnitAt(state, id);
          const hex = translate(locale, "terrain.hex", { id });
          const occupancy = unit
            ? `${translate(locale, `side.${unit.side}`)} · ${translate(locale, `status.${unit.status}`)}`
            : translate(locale, "objective.vacant");
          return (
            <button
              key={id}
              type="button"
              data-objective={id}
              aria-label={translate(locale, "objective.locate", { hex, occupancy })}
              aria-current={locatedHex === id ? "location" : undefined}
              onClick={() => onLocate(id)}
            >
              <svg viewBox="-25 -22 55 44" aria-hidden="true"><ObjectiveFlag unit={unit} /></svg>
              <span><strong>{hex}</strong><small>{occupancy}</small></span>
              <svg className="objective-briefing__locate" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M5 2H2v3m9-3h3v3m0 6v3h-3m-6 0H2v-3" />
                <circle cx="8" cy="8" r="2.4" />
              </svg>
            </button>
          );
        })}
      </div>
      <p>{translate(locale, "objective.rule")}</p>
    </section>
  );
}
