export type PersonRef = { id: string; username: string; displayName: string | null };
export type RobotRef = { id: string; name: string; slug: string; ownerUsername: string };
export type RoomAction = 'end-turn' | 'clear-line' | 'stop' | 'release-stop';
export type LiveRoom = {
  robot: RobotRef;
  watching: number;
  waiting: number;
  driver: { id: string; username: string } | null;
  turnEndsAt: string | null;
  stoppedBy: string | null;
};
export type ModerationSummary = {
  watching: number;
  driving: number;
  robotsOnline: number;
  robots: number;
  users: number;
  newUsersThisWeek: number;
  turnsToday: number;
  openReports: number;
  activeRestrictions: number;
  rooms: LiveRoom[];
};
export type StaffChatMessage = {
  id: string;
  content: string;
  createdAt: string;
  removed: boolean;
  user: PersonRef;
  robot: RobotRef;
};
export type StaffChatPage = { messages: StaffChatMessage[]; nextBefore: string | null };
export type RestrictionEntry = {
  id: string;
  action: 'TIMEOUT' | 'BAN';
  reason: string | null;
  createdAt: string;
  expiresAt: string | null;
  active: boolean;
  user: PersonRef;
  robot: RobotRef;
  moderator: PersonRef | null;
};
export type PersonDetails = PersonRef & {
  role: 'USER' | 'MOD' | 'ADMIN';
  isActive: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  /** Only for admins */
  email: string | null;
  emailVerified: boolean;
  robots: Array<RobotRef & { status: string; takenOffline: boolean }>;
  turns: number;
  messages: number;
  restrictions: RestrictionEntry[];
  reports: Array<{ id: string; reason: string; details: string | null; status: 'OPEN' | 'RESOLVED'; createdAt: string; robot: RobotRef | null }>;
};
export type ModerationLogEntry = {
  id: string;
  createdAt: string;
  actor: PersonRef | null;
  /** e.g. ban, timeout, unban, remove_chat, remove_message, take_robot_offline, allow_robot_again, end_turn, clear_line, stop_robot, release_stop, message_owner, message_person, close_report, reopen_report, update_user, delete_user, sign_out_user, update_robot, delete_robot, update_settings */
  action: string;
  target: string | null;
  detail: string | null;
};
export type ModerationLogPage = { entries: ModerationLogEntry[]; nextBefore: string | null };
export type SiteNotice = { text: string; until: string | null };
export type SiteSettings = {
  registrationOpen: boolean;
  guestChat: boolean;
  blockedWords: string[];
  notice: SiteNotice | null;
};
export type PublicSite = { registrationOpen: boolean; notice: SiteNotice | null };
export type RobotActivity = {
  driver: { id: string; username: string } | null;
  turnEndsAt: string | null;
  stoppedBy: string | null;
  watching: number;
  line: Array<PersonRef & { position: number }>;
  week: { turns: number; people: number; driveMs: number };
  recentDrivers: Array<PersonRef & { turns: number; driveMs: number; lastAt: string }>;
  restrictions: RestrictionEntry[];
};
