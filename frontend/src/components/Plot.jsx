import Plotly from "plotly.js-basic-dist-min";
import factoryModule from "react-plotly.js/factory";

// react-plotly.js ships CommonJS; handle both interop shapes.
const createPlotlyComponent = factoryModule.default || factoryModule;
const Plot = createPlotlyComponent(Plotly);
export default Plot;
