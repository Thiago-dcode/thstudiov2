export type PurgeArtistEdgeCacheJobInput = {
  user_id: number;
  /**
   * Names to purge on top of the ones the processor resolves itself (current + still-reserved old
   * usernames). Needed after a hard delete, when the user row is already gone.
   */
  usernames?: string[];
};

/** The homepage purge always covers the same 3 URLs; the id is only there for the logs. */
export type PurgeHomepageEdgeCacheJobInput = {
  portfolio_id?: number;
};
