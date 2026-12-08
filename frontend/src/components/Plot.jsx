import React from "react";
import Plotly from "plotly.js-basic-dist-min";
import factoryModule from "react-plotly.js/factory";

// react-plotly.js ships CommonJS; handle both interop shapes.
const createPlotlyComponent = factoryModule.default || factoryModule;
const BasePlot = createPlotlyComponent(Plotly);

// Every chart fills its container and follows it when the window resizes.
export default function Plot(props) {
  return (
    <BasePlot
      useResizeHandler
      style={{ width: "100%", ...(props.style || {}) }}
      {...props}
      config={{ displaylogo: false, responsive: true, ...(props.config || {}) }}
    />
  );
}
