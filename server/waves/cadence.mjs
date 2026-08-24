import { CronExpressionParser } from "cron-parser";

export function cadenceNextRunAt(cadence, nowIso) {
  if (cadence.type === "manual") return null;
  if (cadence.type === "interval") {
    return new Date(
      new Date(nowIso).getTime() + cadence.intervalMinutes * 60_000,
    ).toISOString();
  }
  if (cadence.type === "cron") {
    return CronExpressionParser.parse(cadence.expr, {
      currentDate: new Date(nowIso),
    }).next().toISOString();
  }
  return null;
}

export function isValidCronExpression(expr) {
  if (typeof expr !== "string" || !expr.trim()) return false;
  try {
    CronExpressionParser.parse(expr.trim());
    return true;
  } catch {
    return false;
  }
}
