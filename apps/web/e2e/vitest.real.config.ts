/** Validation on real photographs kept outside the repository. See `e2e/real/README.md`. */
import { browserSuite } from "./vitest.config";

export default browserSuite(["e2e/real/**/*.e2e.ts"]);
