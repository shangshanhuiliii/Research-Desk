import type { Direction } from "./directionRules.mjs";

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

// Older readings use 、 both inside direction names and between tags. Match the
// longest whole name in this library before splitting the rest. A semicolon or
// comma always separates tags, including when the user edits a suggestion.
export function splitTags(text: string, catalog?: Direction[]): string[] {
  if (!catalog || !text.includes("、")) return uniqueLabels(text.split(/[,，;；、\r\n]+/));
  const compound = catalog.flatMap(d => [d.name,...d.aliases])
    .filter(name => name.includes("、"))
    .map(name => ({name, parts:name.split("、").map(labelKey)}))
    .sort((a,b) => b.parts.length - a.parts.length);
  const tags:string[] = [];
  for (const group of text.split(/[,，;；\r\n]+/)) {
    const values = group.split("、");
    const keys = values.map(labelKey);
    for (let i = 0; i < values.length;) {
      const match = compound.find(d => d.parts.every((part,j) => part === keys[i+j]));
      tags.push(match?.name ?? values[i]);
      i += match?.parts.length ?? 1;
    }
  }
  return uniqueLabels(tags);
}
