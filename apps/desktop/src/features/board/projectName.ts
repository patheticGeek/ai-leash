export function projectName(projectRoot: string): string {
  return projectRoot.split(/[\\/]/).filter(Boolean).pop() ?? projectRoot;
}
