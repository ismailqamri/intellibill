const { Types } = require("mongoose");
const { readReport } = require("../../services/gstReportData");
function period(query) {
  const { from, to } = query;
  if (Object.keys(query).some((k) => !["from", "to"].includes(k))) return null;
  for (const date of [from, to]) {
    if (
      typeof date !== "string" ||
      !/^20\d\d-\d\d-\d\d$/.test(date) ||
      !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date
    )
      return null;
  }
  const start = new Date(from + "T00:00:00+05:30");
  const end = new Date(Date.parse(to + "T00:00:00+05:30") + 86400000);
  if (end <= start || end - start > 366 * 86400000) return null;
  return { start, end };
}
async function getReturns(req, res) {
  if (!Types.ObjectId.isValid(req.user?.id))
    return res.status(401).json({ message: "Account required." });
  const range = period(req.query);
  if (!range)
    return res
      .status(400)
      .json({ message: "Select valid dates in order, up to 366 days." });
  try {
    const report = await readReport(
      new Types.ObjectId(req.user.id),
      range.start,
      range.end,
    );
    res
      .set("Cache-Control", "private, no-store")
      .json({ success: true, from: req.query.from, to: req.query.to, report });
  } catch (err) {
    console.error("GST report failed", err.name);
    res
      .status(500)
      .json({ message: "Could not generate GST reports. Try again." });
  }
}
module.exports = { period, getReturns };
