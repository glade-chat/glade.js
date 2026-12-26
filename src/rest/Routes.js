'use strict';

/** Encodes one path segment, so an id or invite code can't rewrite the request path. */
function seg(value) {
  const str = String(value ?? '');
  if (!str || str === '.' || str === '..') throw new TypeError(`Invalid id: "${str}"`);
  return encodeURIComponent(str);
}

/**
 * Builders for every Glade REST endpoint. Each returns a path *relative to the
 * version prefix*, e.g. `Routes.login()` → `/auth/login`, which the
 * {@link REST} client expands to `<base>/<version>/auth/login`.
 */
export const Routes = {
  // --- Auth ---
  register: () => '/auth/register',
  login: () => '/auth/login',
  loginTwoFactor: () => '/auth/login/2fa',
  twoFactorSetup: () => '/auth/2fa/setup',
  twoFactorEnable: () => '/auth/2fa/enable',
  twoFactorDisable: () => '/auth/2fa/disable',
  refresh: () => '/auth/refresh',
  logout: () => '/auth/logout',
  tokens: () => '/auth/tokens',
  tokensReset: () => '/auth/tokens/reset',
  sessions: () => '/auth/sessions',
  session: (id) => `/auth/sessions/${seg(id)}`,
  authMe: () => '/auth/me',
  forgotPassword: () => '/auth/forgot',
  resetPassword: () => '/auth/reset',

  // --- Users ---
  me: () => '/users/me',
  userSearch: () => '/users',
  user: (id) => `/users/${seg(id)}`,

  // --- Houses ---
  houses: () => '/houses',
  house: (houseId) => `/houses/${seg(houseId)}`,
  houseLeave: (houseId) => `/houses/${seg(houseId)}/leave`,
  houseMembers: (houseId) => `/houses/${seg(houseId)}/members`,
  memberRoles: (houseId, userId) => `/houses/${seg(houseId)}/members/${seg(userId)}/roles`,

  // --- Roles ---
  houseRoles: (houseId) => `/houses/${seg(houseId)}/roles`,
  houseRolesReorder: (houseId) => `/houses/${seg(houseId)}/roles/reorder`,
  role: (roleId) => `/roles/${seg(roleId)}`,

  // --- Rooms (channels) ---
  houseRooms: (houseId) => `/houses/${seg(houseId)}/rooms`,
  houseRoomsReorder: (houseId) => `/houses/${seg(houseId)}/rooms/reorder`,
  room: (roomId) => `/rooms/${seg(roomId)}`,
  roomClone: (roomId) => `/rooms/${seg(roomId)}/clone`,
  roomMessages: (roomId) => `/rooms/${seg(roomId)}/messages`,
  roomPins: (roomId) => `/rooms/${seg(roomId)}/pins`,
  roomPin: (roomId, messageId) => `/rooms/${seg(roomId)}/messages/${seg(messageId)}/pin`,
  roomPermissions: (roomId) => `/rooms/${seg(roomId)}/permissions`,
  roomPermission: (roomId, roleId) => `/rooms/${seg(roomId)}/permissions/${seg(roleId)}`,

  // --- E2E house keys ---
  houseKeysSelf: (houseId) => `/houses/${seg(houseId)}/keys/self`,
  houseKeysMembers: (houseId) => `/houses/${seg(houseId)}/keys/members`,
  houseKeys: (houseId) => `/houses/${seg(houseId)}/keys`,

  // --- DMs ---
  dms: () => '/dms',
  dmMessages: (dmId) => `/dms/${seg(dmId)}/messages`,

  // --- Invites ---
  houseInvites: (houseId) => `/houses/${seg(houseId)}/invites`,
  invite: (code) => `/invites/${seg(code)}`,
  inviteRedeem: (code) => `/invites/${seg(code)}/redeem`,
  inviteRevoke: (id) => `/invites/${seg(id)}`,

  // --- Friends ---
  friends: () => '/friends',
  friendsPending: () => '/friends/pending',
  friendAccept: (id) => `/friends/${seg(id)}/accept`,
  friendDecline: (id) => `/friends/${seg(id)}/decline`,
  friendRemove: (userId) => `/friends/${seg(userId)}`,

  // --- Uploads ---
  uploads: () => '/uploads',

  // --- Billing ---
  subscription: () => '/billing/subscription',
  checkout: () => '/billing/checkout',
  portal: () => '/billing/portal',
};

export default Routes;
