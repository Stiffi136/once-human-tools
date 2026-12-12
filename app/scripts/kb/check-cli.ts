/**
 * npm run kb:check: checks the MDX texts of the knowledge base (see check.ts). Without
 * gamefiles/json only the checks without game data run. Exit code 1 on an error.
 */
import { haveGameData } from "../../tests/game-tables";
import { checkData, checkStructure, formatProblems } from "./check";
import { nodeSource } from "./node-source";
import { scanContent } from "./scan";

const files = scanContent();
const problems = checkStructure(files);
if (haveGameData) problems.push(...(await checkData(files, nodeSource)));
const errors = problems.filter((p) => p.level === "error").length;
const warnings = problems.length - errors;
if (problems.length) console.log(formatProblems(problems));
console.log(
  `kb:check: ${files.length} files, ${errors} errors, ${warnings} warnings` +
    (haveGameData
      ? ""
      : " (no gamefiles/json: references to the game data not checked)"),
);
process.exit(errors ? 1 : 0);
