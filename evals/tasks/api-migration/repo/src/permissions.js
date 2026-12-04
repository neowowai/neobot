import { fetchUser } from "./users.js";

export function canApprove(approverId, requesterId, callback) {
  fetchUser(approverId, (approverErr, approver) => {
    if (approverErr) return callback(approverErr);
    fetchUser(requesterId, (requesterErr, requester) => {
      if (requesterErr) return callback(requesterErr);
      if (approver.id === requester.id) return callback(null, false);
      callback(null, approver.role === "admin" || requester.managerId === approver.id);
    });
  });
}
