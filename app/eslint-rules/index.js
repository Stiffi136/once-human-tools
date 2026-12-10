import noMemberPropToComponent from "./no-member-prop-to-component.js";

/** Local ESLint plugin of this project; registered as `local` in `eslint.config.js`. */
export default {
  meta: { name: "local" },
  rules: {
    "no-member-prop-to-component": noMemberPropToComponent,
  },
};
