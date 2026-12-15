const crypto = require("crypto");
const { Readable } = require("stream");
const { google } = require("googleapis");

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

function getDrive() {
  const credentials = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_KEY);
  const auth = new google.auth.GoogleAuth({
    credentials,
    scopes: ["https://www.googleapis.com/auth/drive"],
  });
  return google.drive({ version: "v3", auth });
}

module.exports = async (req, res) => {
  if (!isAuthed(req)) { res.status(401).json({ error: "unauthorized" }); return; }
  if (req.method !== "POST") { res.status(405).json({ error: "method_not_allowed" }); return; }

  const { filename, mimeType, dataBase64 } = req.body || {};
  if (!filename || !mimeType || !dataBase64) {
    res.status(400).json({ error: "missing_fields" });
    return;
  }

  const folderId = process.env.GOOGLE_DRIVE_FOLDER_ID;
  if (!folderId) { res.status(500).json({ error: "server_not_configured" }); return; }

  try {
    const drive = getDrive();
    const buffer = Buffer.from(dataBase64, "base64");
    const file = await drive.files.create({
      requestBody: { name: filename, parents: [folderId] },
      media: { mimeType, body: Readable.from(buffer) },
      fields: "id, webViewLink",
    });
    res.status(200).json({ url: file.data.webViewLink, fileId: file.data.id });
  } catch (e) {
    res.status(502).json({ error: "drive_upload_failed", message: String((e && e.message) || e) });
  }
};

module.exports.config = {
  api: { bodyParser: { sizeLimit: "10mb" } },
};
