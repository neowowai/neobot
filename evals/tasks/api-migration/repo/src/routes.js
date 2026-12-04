import { fetchUser, NotFoundError, ValidationError } from "./users.js";

export function handleGetUser(req, res) {
  fetchUser(req.params.id, (err, user) => {
    if (err instanceof ValidationError) return res.status(400).json({ error: err.message });
    if (err instanceof NotFoundError) return res.status(404).json({ error: err.message });
    if (err) return res.status(500).json({ error: "internal error" });
    res.status(200).json(user);
  });
}
