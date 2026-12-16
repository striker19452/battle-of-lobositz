import type { Unit } from "../game/types";

export function ObjectiveFlag({ unit }: { unit?: Unit }) {
  return (
    <g className="objective-flag" data-side={unit?.side} data-status={unit?.status}>
      <path className="objective-flag__cloth" d="M-20 17V-17H23L14-6 23 5H-14V17Z" />
      {unit?.status === "disordered" ? (
        <path className="objective-flag__device" d="m-4-10 8 8m0-8-8 8" />
      ) : unit?.side === "prussian" ? (
        <circle className="objective-flag__device" cx="0" cy="-6" r="4" />
      ) : unit?.side === "austrian" ? (
        <path className="objective-flag__device" d="m0-12 6 6-6 6-6-6z" />
      ) : (
        <path className="objective-flag__device" d="M-6-6H6" />
      )}
    </g>
  );
}
