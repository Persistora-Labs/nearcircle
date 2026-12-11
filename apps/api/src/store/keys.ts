import type { Key } from './table';

/**
 * Single-table key design. Every key shape lives here so access patterns stay reviewable.
 * See docs/architecture/data-model.md for the access-pattern table these support.
 *
 * Index usage:
 *   gsi1  fine geo partitions     GEO4#<TYPE>#<geohash4>      sk: time#id
 *   gsi2  coarse geo partitions   GEO3#<TYPE>#<geohash3>      sk: time#id
 *   gsi3  per-user lists          USER#<uid>#<LIST>           sk: time#id
 *   gsi4  global streams/queues   GLOBAL#<TYPE>#<bucket>, REPORTS#OPEN, CIRCLES#ALL
 *   gsi5  per-circle lists        CIRCLE#<id>#POSTS|ACTS      sk: time#id
 */

const k = (pk: string, sk: string): Key => ({ pk, sk });

/** A key range end for "all sort keys that start with prefix". */
export const prefixEnd = (prefix: string) => `${prefix}￿`;

export const keys = {
  user: (uid: string) => k(`USER#${uid}`, 'PROFILE'),
  userPrivate: (uid: string) => k(`USER#${uid}`, 'PRIVATE'),
  identity: (provider: string, subject: string) => k(`IDP#${provider}#${subject}`, 'IDP'),
  username: (name: string) => k(`USERNAME#${name.toLowerCase()}`, 'USERNAME'),
  follow: (follower: string, followee: string) => k(`USER#${follower}`, `FOLLOWS#${followee}`),
  block: (blocker: string, blocked: string) => k(`USER#${blocker}`, `BLOCK#${blocked}`),
  save: (uid: string, postId: string) => k(`USER#${uid}`, `SAVE#${postId}`),
  notification: (uid: string, id: string) => k(`USER#${uid}`, `NOTIF#${id}`),

  activity: (id: string) => k(`ACT#${id}`, 'META'),
  participant: (activityId: string, uid: string) => k(`ACT#${activityId}`, `MEMBER#${uid}`),

  post: (id: string) => k(`POST#${id}`, 'META'),
  reaction: (postId: string, uid: string) => k(`POST#${postId}`, `REACT#${uid}`),

  comment: (parentPk: string, id: string) => k(parentPk, `COMMENT#${id}`),

  circle: (id: string) => k(`CIRCLE#${id}`, 'META'),
  circleSlug: (slug: string) => k(`SLUG#${slug}`, 'SLUG'),
  circleMember: (circleId: string, uid: string) => k(`CIRCLE#${circleId}`, `MEMBER#${uid}`),

  report: (id: string) => k(`REPORT#${id}`, 'META'),
  reportBy: (targetType: string, targetId: string, reporter: string) =>
    k(`REPORTED#${targetType}#${targetId}`, `BY#${reporter}`),

  tag: (tag: string, postId: string) => k(`TAG#${tag}`, postId),
  topic: (interest: string, month: string, postId: string) => k(`TOPIC#${interest}#${month}`, postId),
  token: (type: string, token: string, id: string) => k(`TOK#${type}#${token.slice(0, 2)}`, `${token}#${id}`),

  rate: (bucket: string, subject: string, window: string) => k(`RL#${bucket}#${subject}`, window),
  idempotency: (uid: string, key: string) => k(`IDEM#${uid}#${key}`, 'IDEM'),
  audit: (day: string, id: string) => k(`AUDIT#${day}`, id),
};

export const geoPk = {
  fine: (type: 'ACT' | 'POST' | 'CIRCLE' | 'PERSON', cell: string) => `GEO4#${type}#${cell.slice(0, 4)}`,
  coarse: (type: 'ACT' | 'POST' | 'CIRCLE', cell: string) => `GEO3#${type}#${cell.slice(0, 3)}`,
};

export const listPk = (uid: string, list: string) => `USER#${uid}#${list}`;
export const circleListPk = (circleId: string, list: 'POSTS' | 'ACTS') => `CIRCLE#${circleId}#${list}`;
export const globalPostsPk = (day: string) => `GLOBAL#POST#${day}`;
export const globalActsPk = (month: string) => `GLOBAL#ACT#${month}`;
export const OPEN_REPORTS_PK = 'REPORTS#OPEN';
export const ALL_CIRCLES_PK = 'CIRCLES#ALL';
