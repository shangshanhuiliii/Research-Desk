export function cleanLabel(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

export function labelKey(value: string): string {
  return cleanLabel(value).toLowerCase();
}

export function uniqueLabels(values: readonly string[]): string[] {
  const names = new Map<string, string>();
  for (const value of values) {
    const name = cleanLabel(value);
    const key = labelKey(name);
    if (name && !names.has(key)) names.set(key, name);
  }
  return [...names.values()];
}

export function splitTags(text: string): string[] {
  return uniqueLabels(text.split(/[,，;；、\r\n]+/));
}
