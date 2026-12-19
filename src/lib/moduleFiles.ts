/** A file the loaders import from src/commands, src/events or src/menus: a .ts or .js module, never a test or a type declaration. */
export function isModuleFile(file: string): boolean {
  return (file.endsWith('.ts') || file.endsWith('.js')) && !/\.test\.[jt]s$/.test(file) && !file.endsWith('.d.ts');
}
