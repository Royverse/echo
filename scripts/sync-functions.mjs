// Copies the plan table to the server functions, so the model's answer is checked by the same code
// on both sides. Run after changing src/plan/schema.js: npm run sync
import { readFileSync, writeFileSync } from 'node:fs';

const from = new URL('../src/plan/schema.js', import.meta.url);
const to = new URL('../netlify/functions/_plan.mjs', import.meta.url);
writeFileSync(to, `// Copied from the ECHO repo's src/plan/schema.js by \`npm run sync\`. Edit it there.\n${readFileSync(from, 'utf8')}`);
console.log('netlify/functions/_plan.mjs is up to date');
