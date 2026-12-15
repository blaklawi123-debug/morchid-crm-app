const crypto = require("crypto");

function secret() {
  const s = process.env.CRM_SESSION_SECRET || process.env.CRM_PASSWORD;
  if (!s) throw new Error("CRM_PASSWORD / CRM_SESSION_SECRET is not set");
  return s;
}

function sign(value) {
  return crypto.createHmac("sha256", secret()).update(value).digest("hex");
}

function makeSessionCookie() {
  const value = "ok";
  const sig = sign(value);
  const maxAge = 60 * 60 * 24 * 30;
  return `crm_session=${value}.${sig}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    res.status(405).json({ error: "method_not_allowed" });
    return;
  }
  const expected = process.env.CRM_PASSWORD;
  if (!expected) {
    res.status(500).json({ error: "server_not_configured" });
    return;
  }
  const { password } = req.body || {};
  if (password !== expected) {
    res.status(401).json({ error: "wrong_password" });
    return;
  }
  res.setHeader("Set-Cookie", makeSessionCookie());
  res.status(200).json({ ok: true });
};
