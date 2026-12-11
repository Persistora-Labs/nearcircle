export interface Interest {
  id: string;
  label: string;
  emoji: string;
  group: InterestGroup;
}

export type InterestGroup = 'sports' | 'outdoors' | 'social' | 'tech' | 'creative' | 'community' | 'wellness';

export const INTEREST_GROUPS: Record<InterestGroup, string> = {
  sports: 'Sports',
  outdoors: 'Outdoors',
  social: 'Social',
  tech: 'Tech & careers',
  creative: 'Creative',
  community: 'Community',
  wellness: 'Wellness',
};

export const INTERESTS: readonly Interest[] = [
  { id: 'badminton', label: 'Badminton', emoji: '🏸', group: 'sports' },
  { id: 'cricket', label: 'Cricket', emoji: '🏏', group: 'sports' },
  { id: 'tennis', label: 'Tennis', emoji: '🎾', group: 'sports' },
  { id: 'pickleball', label: 'Pickleball', emoji: '🏓', group: 'sports' },
  { id: 'basketball', label: 'Basketball', emoji: '🏀', group: 'sports' },
  { id: 'soccer', label: 'Soccer', emoji: '⚽', group: 'sports' },
  { id: 'volleyball', label: 'Volleyball', emoji: '🏐', group: 'sports' },
  { id: 'running', label: 'Running', emoji: '🏃', group: 'sports' },
  { id: 'cycling', label: 'Cycling', emoji: '🚴', group: 'sports' },
  { id: 'hiking', label: 'Hiking', emoji: '🥾', group: 'outdoors' },
  { id: 'camping', label: 'Camping', emoji: '🏕️', group: 'outdoors' },
  { id: 'climbing', label: 'Climbing', emoji: '🧗', group: 'outdoors' },
  { id: 'kayaking', label: 'Paddling', emoji: '🛶', group: 'outdoors' },
  { id: 'coffee', label: 'Coffee meetups', emoji: '☕', group: 'social' },
  { id: 'board-games', label: 'Board games', emoji: '🎲', group: 'social' },
  { id: 'food', label: 'Food & dining', emoji: '🍜', group: 'social' },
  { id: 'travel', label: 'Travel', emoji: '🧳', group: 'social' },
  { id: 'new-in-town', label: 'New in town', emoji: '📍', group: 'social' },
  { id: 'language-exchange', label: 'Language exchange', emoji: '🗣️', group: 'social' },
  { id: 'tech', label: 'Software & tech', emoji: '💻', group: 'tech' },
  { id: 'startups', label: 'Startups', emoji: '🚀', group: 'tech' },
  { id: 'ai', label: 'AI & data', emoji: '🧠', group: 'tech' },
  { id: 'networking', label: 'Professional networking', emoji: '🤝', group: 'tech' },
  { id: 'design', label: 'Design', emoji: '🎨', group: 'creative' },
  { id: 'photography', label: 'Photography', emoji: '📷', group: 'creative' },
  { id: 'music', label: 'Music', emoji: '🎸', group: 'creative' },
  { id: 'books', label: 'Books', emoji: '📚', group: 'creative' },
  { id: 'culture', label: 'Culture & festivals', emoji: '🪔', group: 'community' },
  { id: 'volunteering', label: 'Volunteering', emoji: '🌱', group: 'community' },
  { id: 'parents', label: 'Parents', emoji: '🧸', group: 'community' },
  { id: 'pets', label: 'Pets', emoji: '🐕', group: 'community' },
  { id: 'fitness', label: 'Fitness', emoji: '💪', group: 'wellness' },
  { id: 'yoga', label: 'Yoga', emoji: '🧘', group: 'wellness' },
] as const;

export const INTEREST_IDS = INTERESTS.map((i) => i.id);
export const interestById = new Map(INTERESTS.map((i) => [i.id, i]));

export const ACTIVITY_CATEGORIES = [
  { id: 'sports', label: 'Sports', emoji: '🏸' },
  { id: 'outdoors', label: 'Outdoors', emoji: '🥾' },
  { id: 'social', label: 'Social', emoji: '☕' },
  { id: 'games', label: 'Games', emoji: '🎲' },
  { id: 'tech', label: 'Tech', emoji: '💻' },
  { id: 'startups', label: 'Startups', emoji: '🚀' },
  { id: 'fitness', label: 'Fitness', emoji: '💪' },
  { id: 'culture', label: 'Culture', emoji: '🪔' },
  { id: 'professional', label: 'Professional', emoji: '🤝' },
  { id: 'volunteering', label: 'Volunteering', emoji: '🌱' },
  { id: 'travel', label: 'Travel', emoji: '🧳' },
  { id: 'other', label: 'Other', emoji: '✨' },
] as const;

export type ActivityCategory = (typeof ACTIVITY_CATEGORIES)[number]['id'];
export const ACTIVITY_CATEGORY_IDS = ACTIVITY_CATEGORIES.map((c) => c.id) as [ActivityCategory, ...ActivityCategory[]];

export const REACTIONS = [
  { id: 'like', emoji: '👍', label: 'Like' },
  { id: 'love', emoji: '❤️', label: 'Love' },
  { id: 'haha', emoji: '😄', label: 'Haha' },
  { id: 'wow', emoji: '😮', label: 'Wow' },
  { id: 'cheer', emoji: '🙌', label: 'Cheer' },
] as const;
export type ReactionType = (typeof REACTIONS)[number]['id'];
export const REACTION_IDS = REACTIONS.map((r) => r.id) as [ReactionType, ...ReactionType[]];

export const REPORT_REASONS = [
  { id: 'spam', label: 'Spam or scam' },
  { id: 'harassment', label: 'Harassment or bullying' },
  { id: 'hate', label: 'Hate or discrimination' },
  { id: 'impersonation', label: 'Impersonation or fake account' },
  { id: 'safety', label: 'Threat to someone’s safety' },
  { id: 'sexual', label: 'Sexual content' },
  { id: 'minor', label: 'May be under 18' },
  { id: 'privacy', label: 'Shares private information' },
  { id: 'other', label: 'Something else' },
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number]['id'];
export const REPORT_REASON_IDS = REPORT_REASONS.map((r) => r.id) as [ReportReason, ...ReportReason[]];

export const RESERVED_USERNAMES = new Set([
  'admin', 'administrator', 'root', 'nearcircle', 'near_circle', 'persistora', 'support', 'help', 'api',
  'www', 'mail', 'staff', 'moderator', 'mod', 'security', 'official', 'about', 'settings', 'login',
  'logout', 'signup', 'register', 'explore', 'circles', 'create', 'profile', 'privacy', 'terms', 'me',
  'null', 'undefined', 'system', 'team', 'trust', 'safety',
]);

export const LIMITS = {
  usernameMin: 3,
  usernameMax: 24,
  displayNameMax: 50,
  bioMax: 280,
  postMax: 2000,
  commentMax: 1000,
  titleMax: 100,
  descriptionMax: 4000,
  circleNameMax: 60,
  circleRulesMax: 10,
  interestsMax: 15,
  interestsMin: 1,
  hashtagsMax: 10,
  imagesPerPost: 4,
  imageBytesMax: 1_500_000,
  imageDimensionMax: 1600,
  participantsMax: 500,
  pageSizeMax: 50,
} as const;

/** Launch markets. Coordinates are public city-center points (not user data). */
export interface Place {
  id: string;
  name: string;
  region: string;
  country: string;
  lat: number;
  lng: number;
}

export const PLACES: readonly Place[] = [
  { id: 'us-nc-cary', name: 'Cary', region: 'NC', country: 'US', lat: 35.7915, lng: -78.7811 },
  { id: 'us-nc-morrisville', name: 'Morrisville', region: 'NC', country: 'US', lat: 35.8235, lng: -78.8256 },
  { id: 'us-nc-raleigh', name: 'Raleigh', region: 'NC', country: 'US', lat: 35.7796, lng: -78.6382 },
  { id: 'us-nc-durham', name: 'Durham', region: 'NC', country: 'US', lat: 35.994, lng: -78.8986 },
  { id: 'us-nc-apex', name: 'Apex', region: 'NC', country: 'US', lat: 35.7327, lng: -78.8503 },
  { id: 'us-nc-rtp', name: 'Research Triangle Park', region: 'NC', country: 'US', lat: 35.8992, lng: -78.8636 },
  { id: 'us-nc-chapel-hill', name: 'Chapel Hill', region: 'NC', country: 'US', lat: 35.9132, lng: -79.0558 },
  { id: 'us-nc-wake-forest', name: 'Wake Forest', region: 'NC', country: 'US', lat: 35.9799, lng: -78.5097 },
  { id: 'us-nc-holly-springs', name: 'Holly Springs', region: 'NC', country: 'US', lat: 35.6513, lng: -78.8336 },
  { id: 'us-nc-charlotte', name: 'Charlotte', region: 'NC', country: 'US', lat: 35.2271, lng: -80.8431 },
  { id: 'us-ny-new-york', name: 'New York', region: 'NY', country: 'US', lat: 40.7128, lng: -74.006 },
  { id: 'us-ca-san-francisco', name: 'San Francisco', region: 'CA', country: 'US', lat: 37.7749, lng: -122.4194 },
  { id: 'us-wa-seattle', name: 'Seattle', region: 'WA', country: 'US', lat: 47.6062, lng: -122.3321 },
  { id: 'us-tx-austin', name: 'Austin', region: 'TX', country: 'US', lat: 30.2672, lng: -97.7431 },
  { id: 'us-il-chicago', name: 'Chicago', region: 'IL', country: 'US', lat: 41.8781, lng: -87.6298 },
  { id: 'ca-on-toronto', name: 'Toronto', region: 'ON', country: 'CA', lat: 43.6532, lng: -79.3832 },
  { id: 'gb-london', name: 'London', region: 'England', country: 'GB', lat: 51.5072, lng: -0.1276 },
  { id: 'in-ka-bengaluru', name: 'Bengaluru', region: 'Karnataka', country: 'IN', lat: 12.9716, lng: 77.5946 },
  { id: 'in-tg-hyderabad', name: 'Hyderabad', region: 'Telangana', country: 'IN', lat: 17.385, lng: 78.4867 },
  { id: 'sg-singapore', name: 'Singapore', region: '', country: 'SG', lat: 1.3521, lng: 103.8198 },
  { id: 'au-nsw-sydney', name: 'Sydney', region: 'NSW', country: 'AU', lat: -33.8688, lng: 151.2093 },
  { id: 'de-be-berlin', name: 'Berlin', region: 'Berlin', country: 'DE', lat: 52.52, lng: 13.405 },
] as const;

export const placeById = new Map(PLACES.map((p) => [p.id, p]));
