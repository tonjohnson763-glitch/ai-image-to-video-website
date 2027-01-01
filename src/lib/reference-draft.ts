export function trimExtras<T>(files: T[], limit: number) {
  return files.slice(0, Math.max(0, limit - 1));
}
