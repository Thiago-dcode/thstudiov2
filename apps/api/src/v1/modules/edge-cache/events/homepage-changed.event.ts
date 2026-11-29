/**
 * Something the homepage (`/`, `/es`, `/pt`) renders has changed, so its edge-cached HTML must be
 * purged. Emit only after the write and the in-request Redis drop of what it renders (today the
 * featured portfolio), so the purge never runs ahead of the data.
 */
export class HomepageChangedEvent {
  constructor(
    /** The featured portfolio behind the change, for the logs only. */
    public readonly portfolioId?: number,
  ) {}
}
