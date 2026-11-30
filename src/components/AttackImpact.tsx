import { useEffect, useRef } from "react";
import type { Unit } from "../game/types";

export interface AttackImpactState {
  phase: "impact" | "fade";
  kind: "blast" | "saber";
  defender: Unit;
  onComplete: () => void;
}

const SABER_SWEEP = "M-35 21Q-2 9 35-28Q17 7-29 28Z";

export function useAttackAnimationCompletion(onComplete?: () => void, staticDuration = 0) {
  const animationRef = useRef<SVGGElement>(null);

  useEffect(() => {
    if (!onComplete) return;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const animations = reducedMotion
      ? []
      : animationRef.current?.getAnimations?.({ subtree: true }) ?? [];
    const duration = Math.max(0, ...animations.map((animation) => {
      const endTime = animation.effect?.getComputedTiming().endTime;
      return typeof endTime === "number" && Number.isFinite(endTime) ? endTime : 500;
    }));

    let active = true;
    function finish() {
      if (!active) return;
      active = false;
      window.clearTimeout(timer);
      onComplete?.();
    }

    // Finish even if the browser stops advancing its animation timeline.
    const timer = window.setTimeout(finish, animations.length > 0 ? duration + 180 : staticDuration);
    if (animations.length > 0) {
      void Promise.allSettled(animations.map((animation) => animation.finished)).then(finish);
    }

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [onComplete, staticDuration]);

  return animationRef;
}

export function AttackImpact({
  kind,
  rotation,
  onComplete
}: {
  kind: AttackImpactState["kind"];
  rotation: number;
  onComplete: () => void;
}) {
  const impactRef = useAttackAnimationCompletion(onComplete, 160);
  return (
    <g
      ref={impactRef}
      className={`attack-impact attack-impact--${kind}`}
      transform={`translate(42 42) rotate(${rotation})`}
      aria-hidden="true"
      pointerEvents="none"
    >
      <g className="attack-impact__motion">
        {kind === "blast" ? (
          <>
            <g className="attack-impact__smoke">
              <circle cx="-17" cy="-6" r="15" />
              <circle cx="1" cy="-16" r="18" />
              <circle cx="18" cy="-4" r="14" />
              <circle cx="-2" cy="9" r="18" />
            </g>
            <circle className="attack-impact__wave" r="27" />
            <g className="attack-impact__flash">
              <path d="M0-33L7-15 24-24 19-8 36-4 19 4 30 19 12 14 5 34-4 17-22 25-15 8-35 3-18-5-26-22-8-15Z" />
              <path className="attack-impact__core" d="M0-16L4-6 16-8 9 0 16 8 5 6 0 18-5 6-16 8-8 0-15-9-4-6Z" />
            </g>
          </>
        ) : (
          <>
            <path className="attack-impact__sweep" d={SABER_SWEEP} />
            <g transform="scale(-1 1)">
              <path className="attack-impact__sweep attack-impact__sweep--second" d={SABER_SWEEP} />
            </g>
            <path className="attack-impact__wave attack-impact__sparks" d="M0-13V-23M11-6l11-6M11 7l11 6M0 13v10M-11 7l-11 6M-11-6l-11-6" />
          </>
        )}
      </g>
      <circle className="attack-impact__still" r="31" />
    </g>
  );
}
