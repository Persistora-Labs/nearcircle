import type { ActivityCategory, ReactionType } from './constants';
import type { Settings } from './schemas';

/** Public views returned by the API. None of these carry cells, coordinates, emails or birth dates. */

export interface UserSummary {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface PublicProfile extends UserSummary {
  bio: string;
  interests: string[];
  areaLabel: string | null;
  joinedAt: string;
  followerCount: number;
  followingCount: number;
  isFollowing: boolean;
  isSelf: boolean;
  isBlocked: boolean;
  visibility: 'full' | 'limited';
}

export interface Me extends UserSummary {
  bio: string;
  interests: string[];
  areaLabel: string | null;
  hasLocation: boolean;
  onboarded: boolean;
  role: 'user' | 'admin';
  settings: Settings;
  followerCount: number;
  followingCount: number;
  createdAt: string;
}

export interface ActivityView {
  id: string;
  title: string;
  description: string;
  category: ActivityCategory;
  interests: string[];
  startsAt: string;
  endsAt: string | null;
  venueName: string;
  areaLabel: string;
  distance: string | null;
  maxParticipants: number;
  participantCount: number;
  commentCount: number;
  status: 'scheduled' | 'cancelled' | 'removed';
  organizer: UserSummary;
  circle: { id: string; name: string; slug: string } | null;
  joined: boolean;
  isOrganizer: boolean;
  createdAt: string;
  shareUrl: string;
}

export interface PostView {
  id: string;
  body: string;
  hashtags: string[];
  interests: string[];
  imageUrls: string[];
  author: UserSummary;
  areaLabel: string | null;
  distance: string | null;
  circle: { id: string; name: string; slug: string } | null;
  reactionCounts: Partial<Record<ReactionType, number>>;
  myReaction: ReactionType | null;
  commentCount: number;
  saved: boolean;
  createdAt: string;
  status: 'published' | 'removed' | 'hidden';
  shareUrl: string;
}

export interface CommentView {
  id: string;
  body: string;
  author: UserSummary;
  parentId: string | null;
  createdAt: string;
  removed: boolean;
}

export interface CircleView {
  id: string;
  slug: string;
  name: string;
  description: string;
  visibility: 'public' | 'private';
  interests: string[];
  rules: string[];
  areaLabel: string | null;
  distance: string | null;
  memberCount: number;
  membership: 'none' | 'pending' | 'member' | 'moderator' | 'owner';
  createdAt: string;
  shareUrl: string;
}

export interface PersonSuggestion extends UserSummary {
  bio: string;
  sharedInterests: string[];
  distance: string;
}

export interface NotificationView {
  id: string;
  kind: 'follow' | 'activity_join' | 'activity_update' | 'comment' | 'reaction' | 'circle_join' | 'moderation';
  actor: UserSummary | null;
  text: string;
  link: string;
  createdAt: string;
  read: boolean;
}

export interface Page<T> {
  items: T[];
  cursor: string | null;
}

export interface ApiErrorBody {
  error: { code: string; message: string; fields?: Record<string, string> };
}
