export const median = (values: number[]): number => { if (!values.length) return 0; const s = [...values].sort((a, b) => a - b); return s[s.length >> 1]!; };
