import type { AttackResolution, HexId, Locale, Unit } from "../game/types";
import { translate } from "../i18n";

export interface CombatReport {
  attackers: Unit[];
  defender: Unit;
  targetHex: HexId;
  resolution: AttackResolution;
}

interface FormulaTerm {
  key: string;
  label: string;
  value: number;
}

function Formula({
  label,
  terms,
  total
}: {
  label: string;
  terms: FormulaTerm[];
  total: number;
}) {
  return (
    <section className="combat-formula">
      <h3>{label} <strong>{total}</strong></h3>
      <dl>
        {terms.map(({ key, label, value }) => (
          <div key={key}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function CombatResult({
  locale,
  report
}: {
  locale: Locale;
  report: CombatReport;
}) {
  const { attackers, defender, targetHex, resolution } = report;
  const attackerSide = attackers[0].side;
  const attackerIds = attackers.map(({ id }) => id).join(" + ");
  const margin = resolution.attackTotal - resolution.defenseTotal;
  const defenseTerms: FormulaTerm[] = [
    {
      key: "base",
      label: translate(locale, "combat.term.base"),
      value: resolution.defenseBase
    },
    {
      key: "terrain",
      label: translate(locale, "combat.term.terrain"),
      value: resolution.defenseTerrainBonus
    }
  ];
  if (resolution.defenseFieldworksBonus > 0) {
    defenseTerms.push({
      key: "fieldworks",
      label: translate(locale, "combat.term.fieldworks"),
      value: resolution.defenseFieldworksBonus
    });
  }
  if (resolution.defenseElevationBonus > 0) {
    defenseTerms.push({
      key: "elevation",
      label: translate(locale, "combat.term.elevation"),
      value: resolution.defenseElevationBonus
    });
  }

  return (
    <section
      className={`combat-result combat-result--${resolution.outcome}`}
      role="status"
      aria-live="polite"
    >
      <header className="combat-result__heading">
        <img
          className="combat-result__etching"
          src={`${import.meta.env.BASE_URL}assets/lobositz-dispatch.webp`}
          alt=""
        />
        <h2>{translate(locale, "combat.title")}</h2>
        <div className="combat-result__opponents">
          <span className="combat-result__unit">
            <i className={`side-mark side-mark--${attackerSide}`} role="img" aria-label={translate(locale, `side.${attackerSide}`)} />
            {attackerIds}
          </span>
          <span aria-hidden="true">→</span>
          <span className="combat-result__unit">
            <i className={`side-mark side-mark--${defender.side}`} role="img" aria-label={translate(locale, `side.${defender.side}`)} />
            {defender.id}
          </span>
          <span className="combat-result__hex">{translate(locale, "terrain.hex", { id: targetHex })}</span>
        </div>
      </header>

      <div className="combat-result__verdict">
        <div>
          <strong>{translate(locale, `combat.result.${resolution.outcome}`)}</strong>
          <span>{translate(locale, "combat.margin", {
            value: new Intl.NumberFormat(locale, { signDisplay: "exceptZero" }).format(margin)
          })}</span>
        </div>
        <p className="combat-result__outcome">
          {translate(locale, `combat.reason.${resolution.outcomeReason}`, {
            hex: resolution.retreatHex ?? ""
          })}
        </p>
      </div>
      <div className="combat-result__formulas">
        <Formula
          label={translate(locale, "combat.attack")}
          terms={[
            {
              key: "base",
              label: translate(locale, "combat.term.base"),
              value: resolution.attackFactor
            },
            {
              key: "die",
              label: translate(locale, "combat.term.die"),
              value: resolution.die
            }
          ]}
          total={resolution.attackTotal}
        />
        <Formula
          label={translate(locale, "combat.defense")}
          terms={defenseTerms}
          total={resolution.defenseTotal}
        />
      </div>

    </section>
  );
}
