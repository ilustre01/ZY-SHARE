import path from 'node:path';

export function isPathInsideDirectory(candidatePath: string, baseDirectory: string): boolean {
  const resolvedCandidate = path.resolve(candidatePath);
  const resolvedBase = path.resolve(baseDirectory);
  if (resolvedCandidate === resolvedBase) return true;
  const normalizedBase = resolvedBase.endsWith(path.sep) ? resolvedBase : resolvedBase + path.sep;
  if (process.platform === 'win32') {
    return resolvedCandidate.toLowerCase().startsWith(normalizedBase.toLowerCase());
  }
  return resolvedCandidate.startsWith(normalizedBase);
}

export function isPathInsideAnyDirectory(candidatePath: string, allowedDirectories: string[]): boolean {
  return allowedDirectories.some((dir) => dir && isPathInsideDirectory(candidatePath, dir));
}

export function sanitizeFolderInput(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes('\0')) {
    throw new Error('Ruta de carpeta inválida');
  }
  return path.resolve(trimmed);
}
