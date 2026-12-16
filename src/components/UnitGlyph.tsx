import type { UnitKind } from "../game/types";

export function UnitGlyph({ kind }: { kind: UnitKind }) {
  if (kind === "artillery") {
    return (
      <g className="unit-glyph">
        <path d="M16 37 62 27l7-4 2 7-9 2-14 9-30 4zM29 44l-9 11h6l12-11z" />
        <circle cx="42" cy="44" r="11" className="unit-glyph__wheel" />
        <path d="M42 35v18m-9-9h18m-15-6 12 12m0-12L36 50" className="unit-glyph__line" />
        <circle cx="42" cy="44" r="2.8" />
      </g>
    );
  }

  if (kind === "cavalry" || kind === "lightCavalry") {
    return (
      <g className="unit-glyph">
        <path d="M15 43c5 1 9-1 13-5 6-7 12-8 23-7l5-4 4-8 3 5 4-3 1 7 5 9-4 5-7-4-4 6 3 7 5 3h-7l-7-9-10 1-8 9h-6l6-10-7-2-7 6-6-1 7-5z" />
        <path d="m31 23 9-5 7 5-4 2-2 8 9 3-1 5-14-4-2-10z" />
        <path d="m41 28 8 3 10-3M46 23l7-12" className="unit-glyph__line" />
      </g>
    );
  }

  return (
    <g className="unit-glyph">
      <path d="M31 28h19l-3-3-2-6-6 3-5-1zM37 29h10l1 7 10 5-2 4-12-4-4 8 7 5-4 4-9-7-5 6h-6l7-10 3-13z" />
      <path d="m24 40 35-8 7-3m-5 4 9-7" className="unit-glyph__line" />
      {kind !== "lightInfantry" && <path d="M21 25h11l-3-6-5 3zM25 27h8l-3 11-7 2-2-4z" className="unit-glyph__second-rank" />}
    </g>
  );
}
