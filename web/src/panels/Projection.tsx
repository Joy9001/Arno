import { useMemo, useState, type FormEvent } from "react";
import { AffordabilityLab } from "../chat/widgets";
import { parseProjectionReceipt } from "../projectionReceipt";
import { useApi } from "../useApi";
import { MoneyError, MoneyPageHeader, MoneyPageSkeleton, MoneyRefreshing } from "./MoneyBits";

const PRESET_HORIZONS = [
  { days: 90, label: "90d" },
  { days: 180, label: "180d" },
  { days: 365, label: "1y" },
] as const;

export function ProjectionPanel() {
  const [draft, setDraft] = useState("90");
  const [horizon, setHorizon] = useState(90);
  const [formError, setFormError] = useState<string | null>(null);
  const response = useApi<unknown>(`/api/projection?horizon_days=${horizon}`);
  const data = useMemo(() => parseProjectionReceipt(response.data), [response.data]);
  const error = response.error ?? (response.data != null && !data ? "The projection response could not be read." : null);

  function selectPreset(days: number) {
    setFormError(null);
    setDraft(String(days));
    setHorizon(days);
  }

  function changeHorizon(event: FormEvent) {
    event.preventDefault();
    const value = Number(draft);
    if (!Number.isInteger(value) || value < 90 || value > 3650) {
      setFormError("Choose between 90 and 3,650 days.");
      return;
    }
    setFormError(null);
    setHorizon(value);
  }

  return <div className="moneyv">
    <MoneyPageHeader
      title="Timeline"
      description="Past spending and the range of possible balances ahead."
      aside={
        <div className="moneyv-horizon-wrap">
          {response.loading && data && <MoneyRefreshing />}
          <form onSubmit={changeHorizon} className="moneyv-horizon">
            <div className="seg" role="group" aria-label="Projection horizon presets">
              {PRESET_HORIZONS.map((preset) => (
                <button
                  key={preset.days}
                  type="button"
                  aria-pressed={horizon === preset.days}
                  onClick={() => selectPreset(preset.days)}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <label className="moneyv-horizon-custom">
              <span className="sr-only">Projection horizon (days)</span>
              <input
                type="number"
                min="90"
                max="3650"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
              />
              <span className="moneyv-horizon-unit" aria-hidden="true">days</span>
            </label>
            <button type="submit" className="ghost small" disabled={draft === String(horizon)}>
              Apply
            </button>
            {formError && <p className="error moneyv-horizon-error" role="alert">{formError}</p>}
          </form>
        </div>
      }
    />
    {error && <MoneyError title="Projection unavailable" message={error} onRetry={response.reload} />}
    {!data && response.loading && <MoneyPageSkeleton title="Timeline" description="Loading projection…" />}
    {data && <AffordabilityLab key={horizon} seed={data} initialTimeline />}
  </div>;
}
