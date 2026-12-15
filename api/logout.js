module.exports = async (req, res) => {
  res.setHeader("Set-Cookie", "crm_session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0");
  res.status(200).json({ ok: true });
};
