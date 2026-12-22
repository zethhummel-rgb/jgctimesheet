// Business dates follow the job site clock. Stored event timestamps stay in UTC.
const jgcTorontoDate = (() => {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit"
  });
  return (instant = new Date()) => {
    const fields = Object.fromEntries(formatter.formatToParts(instant).map(part => [part.type, part.value]));
    return [fields.year, fields.month, fields.day].join("-");
  };
})();
