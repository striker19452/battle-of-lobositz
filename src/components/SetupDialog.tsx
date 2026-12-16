import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { DEFAULT_GAME_OPTIONS } from "../game/scenario";
import type { ManualSetupMode } from "../game/setup";
import type { GameOptions, Locale, SetupMode, Unit } from "../game/types";
import { translate } from "../i18n";
import { SetupDeployment } from "./SetupDeployment";
import { GameGuide } from "./GameGuide";

interface SetupDialogProps {
  locale: Locale;
  canCancel: boolean;
  onCancel: () => void;
  onLocaleToggle: () => void;
  onStart: (
    mode: SetupMode,
    units: Unit[] | undefined,
    options: GameOptions,
    guided?: boolean
  ) => void;
}

const MODES: SetupMode[] = ["random", "historical", "free"];

export function SetupDialog({
  locale,
  canCancel,
  onCancel,
  onLocaleToggle,
  onStart
}: SetupDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const guidedStartRef = useRef<HTMLButtonElement>(null);
  const placementStartRef = useRef<HTMLButtonElement>(null);
  const returnToModes = useRef(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [selectedMode, setSelectedMode] = useState<SetupMode>("random");
  const [prussianMustEngage, setPrussianMustEngage] = useState(
    DEFAULT_GAME_OPTIONS.prussianMustEngage
  );
  const [deploymentMode, setDeploymentMode] = useState<ManualSetupMode | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    guidedStartRef.current?.focus({ preventScroll: true });
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  useLayoutEffect(() => {
    if (deploymentMode || !returnToModes.current) return;
    returnToModes.current = false;
    placementStartRef.current?.focus();
  }, [deploymentMode]);

  function begin() {
    if (selectedMode === "random") {
      onStart("random", undefined, { prussianMustEngage });
      return;
    }
    setDeploymentMode(selectedMode);
  }

  function goBack() {
    returnToModes.current = true;
    setDeploymentMode(null);
  }

  return (
    <dialog
      ref={dialogRef}
      className={`setup-dialog${deploymentMode ? "" : " setup-dialog--start"}`}
      aria-labelledby="setup-title"
      onCancel={(event) => {
        event.preventDefault();
        if (deploymentMode) goBack();
        else if (canCancel) onCancel();
      }}
    >
      {!deploymentMode ? (
        <div className="setup-mode-view">
          <div className="setup-mode-view__art" aria-hidden="true">
            <img src={`${import.meta.env.BASE_URL}assets/lobositz-dawn.webp`} alt="" />
          </div>
          <div className="setup-mode-view__briefing">
            <header className="setup-dialog__header">
              <div>
                <span>{translate(locale, "app.subtitle")}</span>
                <h2 id="setup-title">{translate(locale, "app.title")}</h2>
              </div>
              <div className="setup-dialog__header-actions">
                <button type="button" aria-label={translate(locale, "app.localeLabel")} onClick={onLocaleToggle}>
                  {translate(locale, "app.locale")}
                </button>
                {canCancel && (
                  <button type="button" onClick={onCancel}>
                    {translate(locale, "setup.cancel")}
                  </button>
                )}
              </div>
            </header>

            <section className="quick-start">
              <p>{translate(locale, "setup.quickIntro")}</p>
              <div className="quick-start__actions">
                <button
                  type="button"
                  ref={guidedStartRef}
                  onClick={() => onStart("random", undefined, DEFAULT_GAME_OPTIONS, true)}
                >
                  {translate(locale, "setup.guidedStart")}
                </button>
                <button
                  type="button"
                  onClick={() => onStart("random", undefined, DEFAULT_GAME_OPTIONS)}
                >
                  {translate(locale, "setup.quickStart")}
                </button>
              </div>
              <p className="quick-start__note">{translate(locale, "setup.quickNote")}</p>
            </section>

            <details
              className="setup-custom"
              open={customOpen}
              onToggle={(event) => setCustomOpen(event.currentTarget.open)}
            >
              <summary>{translate(locale, "setup.custom")}</summary>
              <div
                className="setup-mode-list"
                role="radiogroup"
                aria-label={translate(locale, "setup.custom")}
              >
                {MODES.map((mode) => (
                  <label key={mode}>
                    <input
                      type="radio"
                      name="setup-mode"
                      value={mode}
                      checked={selectedMode === mode}
                      aria-labelledby={`setup-mode-${mode}`}
                      aria-describedby={`setup-description-${mode}`}
                      onChange={() => setSelectedMode(mode)}
                    />
                    <strong id={`setup-mode-${mode}`}>{translate(locale, `setup.mode.${mode}`)}</strong>
                    <small id={`setup-description-${mode}`}>{translate(locale, `setup.mode.${mode}.description`)}</small>
                  </label>
                ))}
              </div>

              <section className="setup-rules" aria-labelledby="setup-rules-title">
                <h3 id="setup-rules-title">{translate(locale, "setup.rules")}</h3>
                <label>
                  <input
                    type="checkbox"
                    checked={prussianMustEngage}
                    onChange={(event) => setPrussianMustEngage(event.currentTarget.checked)}
                  />
                  <span>
                    <strong>{translate(locale, "setup.rule.prussianEngagement")}</strong>
                    <small>{translate(locale, "setup.rule.prussianEngagement.description")}</small>
                  </span>
                </label>
              </section>

              <footer className="setup-mode-view__footer">
                <p>{translate(locale, `setup.mode.${selectedMode}.rule`)}</p>
                <button type="button" ref={placementStartRef} onClick={begin}>
                  {translate(
                    locale,
                    selectedMode === "random" ? "setup.startRandom" : "setup.beginPlacement"
                  )}
                </button>
              </footer>
            </details>

            <GameGuide locale={locale} placement="setup" />
          </div>
        </div>
      ) : (
        <SetupDeployment
          locale={locale}
          mode={deploymentMode}
          onBack={goBack}
          onLocaleToggle={onLocaleToggle}
          onStart={(units) => onStart(deploymentMode, units, { prussianMustEngage })}
        />
      )}
    </dialog>
  );
}
