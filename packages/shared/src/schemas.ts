import { z } from 'zod';
import {
  ACTIVITY_CATEGORY_IDS,
  INTEREST_IDS,
  LIMITS,
  REACTION_IDS,
  REPORT_REASON_IDS,
} from './constants';
import { CONTENT_CELL_PRECISION, isGeohash } from './geo';
import { cleanText, usernameProblem } from './text';

const singleLine = (max: number, min = 1) =>
  z
    .string()
    .transform((s) => cleanText(s))
    .pipe(z.string().min(min).max(max));

const multiLine = (max: number, min = 0) =>
  z
    .string()
    .transform((s) => cleanText(s, { multiline: true }))
    .pipe(z.string().min(min).max(max));

/** A content cell is the only location input the API accepts: clients snap before sending. */
export const cellSchema = z
  .string()
  .refine((v) => isGeohash(v, CONTENT_CELL_PRECISION), 'Expected a geohash cell of precision 6');

export const usernameSchema = z
  .string()
  .transform((s) => s.trim().toLowerCase())
  .superRefine((v, ctx) => {
    const problem = usernameProblem(v);
    if (problem) ctx.addIssue({ code: 'custom', message: problem });
  });

export const interestsSchema = z
  .array(z.enum(INTEREST_IDS as [string, ...string[]]))
  .min(LIMITS.interestsMin)
  .max(LIMITS.interestsMax)
  .transform((a) => [...new Set(a)]);

export const distanceUnitSchema = z.enum(['mi', 'km']);
export const profileVisibilitySchema = z.enum(['public', 'members', 'private']);

export const settingsSchema = z.object({
  discoverable: z.boolean(),
  profileVisibility: profileVisibilitySchema,
  distanceUnit: distanceUnitSchema,
  showArea: z.boolean(),
  allowFollows: z.boolean(),
});
export type Settings = z.infer<typeof settingsSchema>;

export const DEFAULT_SETTINGS: Settings = {
  discoverable: false,
  profileVisibility: 'members',
  distanceUnit: 'mi',
  showArea: true,
  allowFollows: true,
};

export const locationInputSchema = z.object({
  cell: cellSchema,
  areaLabel: singleLine(60),
});
export type LocationInput = z.infer<typeof locationInputSchema>;

export const onboardingSchema = z.object({
  username: usernameSchema,
  displayName: singleLine(LIMITS.displayNameMax),
  birthDate: z.iso.date(),
  bio: multiLine(LIMITS.bioMax).optional(),
  interests: interestsSchema,
  location: locationInputSchema,
  settings: settingsSchema.partial().optional(),
  acceptTerms: z.literal(true),
});
export type OnboardingInput = z.infer<typeof onboardingSchema>;

export const profileUpdateSchema = z.object({
  displayName: singleLine(LIMITS.displayNameMax).optional(),
  bio: multiLine(LIMITS.bioMax).optional(),
  interests: interestsSchema.optional(),
  avatarKey: z.string().max(200).nullable().optional(),
});

export const activityInputSchema = z
  .object({
    title: singleLine(LIMITS.titleMax, 3),
    description: multiLine(LIMITS.descriptionMax),
    category: z.enum(ACTIVITY_CATEGORY_IDS),
    interests: z.array(z.enum(INTEREST_IDS as [string, ...string[]])).max(3).default([]),
    startsAt: z.iso.datetime({ offset: true }),
    endsAt: z.iso.datetime({ offset: true }).optional(),
    venueName: singleLine(120),
    /** Omit to place the activity at the center of the organizer's own area (shown with a distance floor). */
    location: locationInputSchema.optional(),
    maxParticipants: z.number().int().min(2).max(LIMITS.participantsMax),
    circleId: z.string().max(40).optional(),
  })
  .superRefine((v, ctx) => {
    const start = Date.parse(v.startsAt);
    if (v.endsAt && Date.parse(v.endsAt) <= start) {
      ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'End must be after start' });
    }
    if (v.endsAt && Date.parse(v.endsAt) - start > 1000 * 60 * 60 * 24 * 14) {
      ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'Activities can last up to 14 days' });
    }
  });
export type ActivityInput = z.infer<typeof activityInputSchema>;

export const postInputSchema = z
  .object({
    body: multiLine(LIMITS.postMax),
    imageKeys: z.array(z.string().max(200)).max(LIMITS.imagesPerPost).default([]),
    interests: z.array(z.enum(INTEREST_IDS as [string, ...string[]])).max(3).default([]),
    circleId: z.string().max(40).optional(),
    shareLocation: z.boolean().default(true),
  })
  .refine((v) => v.body.length > 0 || v.imageKeys.length > 0, { message: 'Write something or add a photo' });
export type PostInput = z.infer<typeof postInputSchema>;

export const commentInputSchema = z.object({
  body: multiLine(LIMITS.commentMax, 1),
  parentId: z.string().max(40).optional(),
});

export const circleInputSchema = z.object({
  name: singleLine(LIMITS.circleNameMax, 3),
  description: multiLine(LIMITS.descriptionMax),
  visibility: z.enum(['public', 'private']),
  interests: z.array(z.enum(INTEREST_IDS as [string, ...string[]])).min(1).max(5),
  rules: z.array(singleLine(200)).max(LIMITS.circleRulesMax).default([]),
  /** Omit for a global circle; 'area' places it in the creator's own area. */
  location: z.union([locationInputSchema, z.literal('area')]).optional(),
});
export type CircleInput = z.infer<typeof circleInputSchema>;

export const reactionInputSchema = z.object({ type: z.enum(REACTION_IDS) });

export const reportTargetTypeSchema = z.enum(['user', 'post', 'comment', 'activity', 'circle']);
export type ReportTargetType = z.infer<typeof reportTargetTypeSchema>;

export const reportInputSchema = z.object({
  targetType: reportTargetTypeSchema,
  targetId: z.string().min(1).max(80),
  reason: z.enum(REPORT_REASON_IDS),
  details: multiLine(1000).optional(),
});

export const resolveReportSchema = z.object({
  action: z.enum(['dismiss', 'remove_content', 'suspend_user', 'restore_content']),
  note: multiLine(1000).optional(),
});

export const radiusParamSchema = z
  .union([z.literal('global'), z.coerce.number().positive().max(161)])
  .default(16);

export const feedTypeSchema = z.enum(['nearby', 'following', 'trending', 'global', 'interest']);
export type FeedType = z.infer<typeof feedTypeSchema>;
