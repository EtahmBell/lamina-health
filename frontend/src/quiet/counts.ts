import type { HomeProjection } from '../pilotApi.ts'

/** Items waiting on the reader in the Activity inbox: the same rule as GET /home/counts. */
export const inboxCountOf = (home: HomeProjection): number =>
  home.needs_you.filter((item) => item.place === 'inbox').length + home.prepared.length
