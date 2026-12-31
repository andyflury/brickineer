// The order in which the numbers of sets and parts are listed: 9 before 10.
export const byNumber = (a: string, b: string): number => a.localeCompare(b, "en", { numeric: true });
