const crypto = require("crypto");
const { google } = require("googleapis");

const CLIENT_FIELDS = [
  "id", "first", "last", "nat", "dob", "passport", "passportExp",
  "vehicle", "plate", "category", "phone", "email", "email2",
  "route", "stage", "price", "paid", "mer", "gnv", "gnv2",
  "pasw_mygnv", "paswa_mail", "paswa2", "ref", "accom",
  "passportPhotoUrl", "passportPhotoId", "registrationPhotoUrl", "registrationPhotoId",
];
const SHEET_TITLE = "Clients";

function secret() {
  return process.env.CRM_SESSION_SECRET || process.env.CRM_PASSWORD;
}
function sign(value) {
  return crypto.createHmac("sha256", secret()).update(value).digest("hex");
}
function isAuthed(req) {
  const cookie = req.headers.cookie || "";
  const match = cookie.match(/crm_session=([^;]+)/);
  if (!match) return false;
  const [value, sig] = decodeURIComponent(match[1]).split(".");
  if (!value || !sig) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(sign(value)), Buffer.from(sig));
  } catch (e) {
    return false;
  }
}

function getSheets() {
  const credentials = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_KEY);
  const auth = new google.auth.GoogleAuth({
    credentials,
    scopes: ["https://www.googleapis.com/auth/spreadsheets"],
  });
  return google.sheets({ version: "v4", auth });
}

function colLetter(indexZeroBased) {
  let n = indexZeroBased + 1;
  let s = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}
const LAST_COL = colLetter(CLIENT_FIELDS.length - 1);

async function ensureHeaderRow(sheets, sheetId) {
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: sheetId,
    range: `${SHEET_TITLE}!A1:${LAST_COL}1`,
  });
  const header = (res.data.values && res.data.values[0]) || [];
  if (header.length === 0) {
    await sheets.spreadsheets.values.update({
      spreadsheetId: sheetId,
      range: `${SHEET_TITLE}!A1:${LAST_COL}1`,
      valueInputOption: "RAW",
      requestBody: { values: [CLIENT_FIELDS] },
    });
    return CLIENT_FIELDS;
  }
  return header;
}

function rowToObject(header, row) {
  const obj = {};
  header.forEach((key, i) => { obj[key] = row[i] !== undefined ? row[i] : ""; });
  return obj;
}
function objectToRow(header, obj) {
  return header.map((key) => (obj[key] !== undefined && obj[key] !== null ? String(obj[key]) : ""));
}

async function findRowIndexById(sheets, sheetId, header, id) {
  const idCol = header.indexOf("id");
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: sheetId,
    range: `${SHEET_TITLE}!${colLetter(idCol)}2:${colLetter(idCol)}100000`,
  });
  const rows = res.data.values || [];
  for (let i = 0; i < rows.length; i++) {
    if (String((rows[i] || [])[0] || "") === String(id)) return i + 2;
  }
  return -1;
}

async function listClients() {
  const sheetId = process.env.GOOGLE_SHEET_ID;
  const sheets = getSheets();
  const header = await ensureHeaderRow(sheets, sheetId);
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: sheetId,
    range: `${SHEET_TITLE}!A2:${LAST_COL}100000`,
  });
  const rows = res.data.values || [];
  return rows
    .filter((row) => row.some((cell) => cell !== "" && cell !== undefined))
    .map((row) => rowToObject(header, row));
}

async function upsertClient(clientData) {
  const sheetId = process.env.GOOGLE_SHEET_ID;
  const sheets = getSheets();
  const header = await ensureHeaderRow(sheets, sheetId);

  const obj = Object.assign({}, clientData);
  if (!obj.id) obj.id = String(Date.now());

  const existingRow = await findRowIndexById(sheets, sheetId, header, obj.id);
  const values = [objectToRow(header, obj)];

  if (existingRow > 0) {
    await sheets.spreadsheets.values.update({
      spreadsheetId: sheetId,
      range: `${SHEET_TITLE}!A${existingRow}:${LAST_COL}${existingRow}`,
      valueInputOption: "RAW",
      requestBody: { values },
    });
  } else {
    await sheets.spreadsheets.values.append({
      spreadsheetId: sheetId,
      range: `${SHEET_TITLE}!A1:${LAST_COL}1`,
      valueInputOption: "RAW",
      insertDataOption: "INSERT_ROWS",
      requestBody: { values },
    });
  }
  return obj;
}

async function deleteClient(id) {
  const sheetId = process.env.GOOGLE_SHEET_ID;
  const sheets = getSheets();
  const header = await ensureHeaderRow(sheets, sheetId);
  const existingRow = await findRowIndexById(sheets, sheetId, header, id);
  if (existingRow < 0) return false;

  const meta = await sheets.spreadsheets.get({ spreadsheetId: sheetId });
  const tab = meta.data.sheets.find((s) => s.properties.title === SHEET_TITLE);
  if (!tab) throw new Error(`Sheet tab "${SHEET_TITLE}" not found`);

  await sheets.spreadsheets.batchUpdate({
    spreadsheetId: sheetId,
    requestBody: {
      requests: [{
        deleteDimension: {
          range: {
            sheetId: tab.properties.sheetId,
            dimension: "ROWS",
            startIndex: existingRow - 1,
            endIndex: existingRow,
          },
        },
      }],
    },
  });
  return true;
}

module.exports = async (req, res) => {
  if (!isAuthed(req)) { res.status(401).json({ error: "unauthorized" }); return; }

  try {
    if (req.method === "GET") {
      const clients = await listClients();
      res.status(200).json({ clients });
      return;
    }
    if (req.method === "POST") {
      const client = await upsertClient(req.body || {});
      res.status(200).json({ client });
      return;
    }
    if (req.method === "DELETE") {
      const id = (req.query || {}).id;
      if (!id) { res.status(400).json({ error: "missing_id" }); return; }
      const ok = await deleteClient(id);
      res.status(ok ? 200 : 404).json({ ok });
      return;
    }
    res.status(405).json({ error: "method_not_allowed" });
  } catch (e) {
    res.status(502).json({ error: "sheets_error", message: String((e && e.message) || e) });
  }
};
