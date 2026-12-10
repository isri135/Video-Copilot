export const unknown = "Unknown";

export const contextFields = {
  moment: {
    label: "Vlog segment",
    options: ["Intro / outro", "Talking head", "Daily life", "Travel / transit", "Food / drink",
      "Tutorial / demo", "Activity / event", "Interview", "B-roll / cutaway", "Other", "Mixed", unknown],
  },
  location: {
    label: "Location type",
    options: ["Home / studio", "Cafe / restaurant", "Shop / market", "Street / urban", "Nature / outdoors",
      "Vehicle / transit", "Event venue", "Other indoors", "Other outdoors", "Mixed", unknown],
  },
  shot: {
    label: "Shot size",
    options: ["Extreme wide", "Wide", "Medium", "Close-up", "Extreme close-up", "Mixed", unknown],
  },
};

export const groupFields = {
  ...contextFields,
  camera: { label: "Camera model" },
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
