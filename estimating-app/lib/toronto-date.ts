const formatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit",
});

export function torontoDate(instant = new Date()): string {
  if (!Number.isFinite(instant.getTime())) return "";
  const fields = Object.fromEntries(formatter.formatToParts(instant).map(part => [part.type, part.value]));
  return [fields.year, fields.month, fields.day].join("-");
}
