import {defineConfig, globalIgnores} from "eslint/config";
import next from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

export default defineConfig([...next, ...nextTypescript, globalIgnores([".next/**","test-results/**","playwright-report/**","next-env.d.ts","public/map-assets/**"])]);
