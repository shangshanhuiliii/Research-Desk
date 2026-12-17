export interface Direction { id:string; name:string; aliases:string[] }
export const seedDirections:Direction[];
export function directionKey(name:string):string;
export function validDirection(name:unknown):name is string;
export function labelLines(markdown:string):[string,string][];
export function proposedDirection(markdown:string,directions:string[]):string;
export function directionPrompt(basePrompt:string,directions:string[]):string;
