import { getUser } from "./users.js";

export async function canApprove(approverId, requesterId) {
  const approver = await getUser(approverId);
  const requester = await getUser(requesterId);
  if (approver.id === requester.id) return false;
  return approver.role === "admin" || requester.managerId === approver.id;
}
