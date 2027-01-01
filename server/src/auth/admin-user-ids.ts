/** Reads a comma-separated list of the Supabase user IDs of the admins. */
export function parseAdminUserIds(list: string | undefined): ReadonlySet<string> {
  const userIds = (list ?? "").split(",").map((userId) => userId.trim().toLowerCase());
  return new Set(userIds.filter((userId) => userId !== ""));
}

/** "adminUserIds" must hold lowercase IDs, as parseAdminUserIds returns them. */
export function isAdmin(adminUserIds: ReadonlySet<string>, userId: string) {
  return adminUserIds.has(userId.toLowerCase());
}
