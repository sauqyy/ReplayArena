// klinecharts asks for every canvas with willReadFrequently, which makes the browser draw it on the
// processor and upload it each frame: a full-screen chart then drags at a fraction of the screen's rate.
// Nothing here reads pixels back, so the canvases are left to the graphics card.
const getContext = HTMLCanvasElement.prototype.getContext;
HTMLCanvasElement.prototype.getContext = function (type, options) {
  return getContext.call(this, type, options?.willReadFrequently ? { ...options, willReadFrequently: false } : options);
};
