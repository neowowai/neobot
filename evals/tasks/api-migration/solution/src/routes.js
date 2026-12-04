import { getUser, NotFoundError, ValidationError } from "./users.js";

export async function handleGetUser(req, res) {
  let user;
  try {
    user = await getUser(req.params.id);
  } catch (err) {
    if (err instanceof ValidationError) return res.status(400).json({ error: err.message });
    if (err instanceof NotFoundError) return res.status(404).json({ error: err.message });
    return res.status(500).json({ error: "internal error" });
  }
  return res.status(200).json(user);
}
