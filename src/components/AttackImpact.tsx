import { useEffect, useRef } from "react";
import type { LineOfSightResult, Unit } from "../game/types";

export interface AttackImpactState {
  phase: "impact" | "fade";
  kind: "cannon" | "volley" | "saber";
  defender: Unit;
  effective: boolean;
  lines: LineOfSightResult[];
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
  effective,
  rotation,
  onComplete
}: {
  kind: AttackImpactState["kind"];
  effective: boolean;
  rotation: number;
  onComplete: () => void;
}) {
  const impactRef = useAttackAnimationCompletion(onComplete, 160);
  return (
    <g
      ref={impactRef}
      className={`attack-impact attack-impact--${kind}${effective ? "" : " is-ineffective"}`}
      transform={`translate(42 42) rotate(${rotation})`}
      aria-hidden="true"
      pointerEvents="none"
    >
      <g className="attack-impact__motion">
        {kind !== "saber" ? (
          <>
            <g className="attack-impact__smoke">
              <path d="M-31-4Q-37-16-23-21Q-22-34-7-32Q4-41 16-28Q32-31 34-15Q43-8 33 4Q38 15 24 21Q16 31 4 23Q-9 32-20 21Q-36 18-31-4Z" />
              <path className="attack-impact__smoke-light" d="M-22-7Q-31-21-11-20Q-9-31 4-25Q15-35 23-18Q39-12 23 0Q19 12 6 6Q-4 19-19 11Z" />
            </g>
            <circle className="attack-impact__wave" r="29" />
            <path className="attack-impact__flash" d="M-34-9-13-5-23-25-6-12 0-32 5-10 26-21 14-4 35 1 12 7 20 24 4 12-4 33-10 11-29 20-16 4Z" />
            <path className="attack-impact__embers" d="m-30-18-7-4m16-11-3-9m33 9 4-12m20 25 9-4m-3 32 10 3m-28 17 5 10m-39-11-6 6m-22-27-10 2" />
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
      <path className="attack-impact__still" d="M-31-16V-31H-16M16-31H31V-16M31 16V31H16M-16 31H-31V16" />
    </g>
  );
}
