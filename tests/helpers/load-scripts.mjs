import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

// Loads browser scripts (paths relative to the repository root) into one new vm realm, in order, as the page
// does. The realm holds only the given globals and aliases `window` to itself; returns that context.
export function loadScripts(files, globals = {}) {
  const context = vm.createContext({...globals});
  context.window = context;
  for (const file of files) {
    vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context, {filename: file});
  }
  return context;
}
