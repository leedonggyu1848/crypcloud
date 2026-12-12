export default {
  extends: ["stylelint-config-standard"],
  // The same SVG and button elements appear in independent component trees.
  rules: {
    "import-notation": "string",
    "no-descending-specificity": null,
    "selector-max-id": 0,
    "declaration-no-important": true,
  },
};
