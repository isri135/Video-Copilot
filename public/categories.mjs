export const unknown = "Unknown";

export const contextFields = {
  moment: {
    label: "Wedding moment",
    options: ["Getting ready", "Details", "First look", "Ceremony", "Portraits",
      "Cocktail hour", "Reception", "Speeches", "Dancing", "Exit", "Other", "Mixed", unknown],
  },
  location: {
    label: "Location type",
    options: ["Prep room", "Ceremony space", "Reception space", "Garden / park", "Street / urban",
      "Vehicle", "Other indoors", "Other outdoors", "Mixed", unknown],
  },
  shot: {
    label: "Shot size",
    options: ["Extreme wide", "Wide", "Medium", "Close-up", "Extreme close-up", "Mixed", unknown],
  },
};

export const groupFields = {
  ...contextFields,
  camera: { label: "Camera model" },
  sourceFolder: { label: "Source subfolder", readOnly: true },
  lens: { label: "Lens model" },
  lensType: { label: "Lens type", options: ["Prime", "Zoom", unknown] },
  focalLength: { label: "Focal length" },
};

export const sampleRatios = [0.25, 0.5, 0.75];

export function cleanLabels(input) {
  const labels = Object.fromEntries(Object.entries(contextFields).map(([key, { options }]) =>
    [key, options.includes(input?.[key]) ? input[key] : unknown]));
  labels.notes = typeof input?.notes === "string" ? input.notes.trim().slice(0, 500) : "";
  return labels;
}
