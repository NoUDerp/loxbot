import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { MenuCommand } from '../types.js';

const here = dirname(fileURLToPath(import.meta.url));
const menusDir = join(here, '..', 'menus');

/** Discover and import every message menu command in src/menus. */
export async function loadMenus(): Promise<MenuCommand[]> {
  const files = readdirSync(menusDir).filter((f) => (f.endsWith('.js') || f.endsWith('.ts')) && !/\.test\.[jt]s$/.test(f) && !f.endsWith('.d.ts'));
  const menus: MenuCommand[] = [];
  for (const file of files) {
    const mod = await import(pathToFileURL(join(menusDir, file)).href);
    const menu = mod.default as MenuCommand | undefined;
    if (menu?.data && typeof menu.execute === 'function') menus.push(menu);
    else console.warn(`Skipping menu ${file}: missing "data" or "execute" export.`);
  }
  return menus;
}
