import { BOARD_BY_ID } from "../game/scenario";
import type { GameLogEntry, HexId, Locale, Side } from "../game/types";
import { translate } from "../i18n";

const locationFields = ["origin", "target", "destination"] as const;

interface DispatchLogProps {
  locale: Locale;
  log: GameLogEntry[];
  located?: { entryId: number; hexId: HexId };
  onLocate: (entryId: number, hexId: HexId) => void;
}

function dispatchKind(key: string) {
  if (key === "log.move") return "move";
  if (key.startsWith("log.attack.")) return "combat";
  if (key.startsWith("log.retreat")) return "retreat";
  if (key.startsWith("log.pursuit")) return "pursuit";
  if (key.endsWith("Victory")) return "victory";
  if (key === "log.turnStart") return "turn";
  return "order";
}

const dispatchGlyphs = {
  move: "M2 8h11m-4-4 4 4-4 4",
  combat: "M8 1v5m0 4v5M1 8h5m4 0h5M3 3l2 2m6 6 2 2M3 13l2-2m6-6 2-2",
  retreat: "M14 12V8H3m4-4L3 8l4 4",
  pursuit: "M2 4l4 4-4 4m6-8 4 4-4 4",
  victory: "M3 15V2m0 1h10l-2 3 2 3H3",
  turn: "M3 6a5.3 5.3 0 1 1 1 6m-1-9v4h4",
  order: "M3 2h10v12H3zm2 4h6m-6 4h4"
};

export function DispatchLog({ locale, log, located, onLocate }: DispatchLogProps) {
  const entries = log.slice().reverse();
  const recent = entries.slice(0, 2);
  const earlier = entries.slice(2);

  function renderEntry(entry: GameLogEntry) {
    const kind = dispatchKind(entry.key);
    const side: Side | undefined = entry.key === "log.prussianVictory" ? "prussian" : entry.side;
    const sideName = side ? translate(locale, `side.${side}`) : "";
    const attack = entry.values?.attack;
    const defense = entry.values?.defense;
    const showTotals = kind === "combat" && entry.key !== "log.attack.noEffect" &&
      typeof attack === "number" && typeof defense === "number";

    return (
      <li key={entry.id} data-kind={kind} data-side={side}>
        <svg className="dispatch-log__seal" viewBox="0 0 16 16" aria-hidden="true">
          <path d={dispatchGlyphs[kind]} />
        </svg>
        <div className="dispatch-log__entry">
          <div className="dispatch-log__meta">
            <strong>{translate(locale, `dispatch.kind.${kind}`)}</strong>
            {side && <span>{sideName}</span>}
          </div>
          <p>{translate(locale, entry.key, { ...entry.values, side: sideName })}</p>
          {showTotals && (
            <dl className="dispatch-log__totals">
              <div><dt>{translate(locale, "combat.attack")}</dt><dd>{attack}</dd></div>
              <div><dt>{translate(locale, "combat.defense")}</dt><dd>{defense}</dd></div>
            </dl>
          )}
          <div className="dispatch-log__locations">
            {locationFields.map((field) => {
              const value = entry.values?.[field];
              if (typeof value !== "string" || !BOARD_BY_ID.has(value as HexId)) return null;
              const hex = value as HexId;
              const label = translate(locale, `dispatch.hex.${field}`, { hex });
              return (
                <button
                  key={field}
                  type="button"
                  aria-current={located?.entryId === entry.id && located.hexId === hex ? "location" : undefined}
                  aria-label={translate(locale, "dispatch.locate", { location: label })}
                  onClick={() => onLocate(entry.id, hex)}
                >
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M5 2H2v3m9-3h3v3m0 6v3h-3m-6 0H2v-3" />
                    <circle cx="8" cy="8" r="2" />
                  </svg>
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      </li>
    );
  }

  return (
    <section className="dispatch-log" aria-labelledby="dispatch-log-title">
      <header className="dispatch-log__header">
        <img
          className="dispatch-log__art"
          src={`${import.meta.env.BASE_URL}assets/lobositz-order-book.webp`}
          width="1008"
          height="294"
          alt=""
          onError={(event) => { event.currentTarget.hidden = true; }}
        />
        <h2 id="dispatch-log-title">{translate(locale, "panel.log")}</h2>
      </header>
      {recent.length ? (
        <ol className="dispatch-log__recent" aria-live="polite" aria-relevant="additions text">
          {recent.map(renderEntry)}
        </ol>
      ) : (
        <p className="dispatch-log__empty">{translate(locale, "dispatch.empty")}</p>
      )}
      {earlier.length > 0 && (
        <details>
          <summary>{translate(locale, "dispatch.earlier", { count: earlier.length })}</summary>
          <ol start={recent.length + 1}>{earlier.map(renderEntry)}</ol>
        </details>
      )}
    </section>
  );
}
