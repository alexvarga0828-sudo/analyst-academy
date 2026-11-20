import React from "react";

const pctLabel = (v) => `${(v * 100).toFixed(1)}%`;

/** Three linked sliders (low / most likely / high) for one triangular input,
 * with a small picture of the triangle distribution they describe. */
export default function RangeInput({ value, onChange, min, max, step = 0.005 }) {
  const set = (key, raw) => {
    const v = parseFloat(raw);
    let { low, mode, high } = { ...value, [key]: v };
    // keep low <= most likely <= high by pushing the others along
    if (key === "low") { mode = Math.max(mode, low); high = Math.max(high, mode); }
    if (key === "high") { mode = Math.min(mode, high); low = Math.min(low, mode); }
    if (key === "mode") { low = Math.min(low, mode); high = Math.max(high, mode); }
    onChange({ low: +low.toFixed(4), mode: +mode.toFixed(4), high: +high.toFixed(4) });
  };
  const clampPos = (v) => Math.min(100, Math.max(0, ((v - min) / (max - min)) * 100));
  const rows = [
    ["low", "Low"],
    ["mode", "Most likely"],
    ["high", "High"],
  ];
  return (
    <div className="range-input">
      <svg className="tri" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true">
        <line x1="0" y1="23.5" x2="100" y2="23.5" className="tri-axis" />
        <polygon
          points={`${clampPos(value.low)},23.5 ${clampPos(value.mode)},2 ${clampPos(value.high)},23.5`}
          className="tri-shape"
        />
      </svg>
      {rows.map(([k, label]) => (
        <label key={k} className={`slider-row slider-${k}`}>
          <span className="slider-label">{label}</span>
          <input
            type="range"
            min={min}
            max={max}
            step={step}
            value={Math.min(max, Math.max(min, value[k]))}
            onChange={(e) => set(k, e.target.value)}
            aria-label={label}
          />
          <span className="slider-value">{pctLabel(value[k])}</span>
        </label>
      ))}
    </div>
  );
}
