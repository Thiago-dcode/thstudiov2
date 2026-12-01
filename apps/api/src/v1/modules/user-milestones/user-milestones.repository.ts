import { Injectable } from '@nestjs/common';
import { TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { milestoneKey } from '@repo/common-lib/constants/milestones';
import { Query } from '@repo/database/facades';
import {
  UserMilestonesRepository as BaseUserMilestonesRepository,
  rawRows,
} from '@repo/database/repositories/user-milestones';
import { PortfolioRepository } from '../portfolios/portfolio.repository';
import { CollectionRepository } from '../collections/collection.repository';

/**
 * Nest wrapper around the shared user_milestones repository, plus the api-only reads that need
 * api predicates (the listed-portfolio and listed-collection rules live in apps/api).
 */
@Injectable()
export class UserMilestonesRepository extends BaseUserMilestonesRepository {
  constructor() {
    super();
  }

  /**
   * Records `first_portfolio_published` when the user's portfolio is listed (the artist page rule,
   * `LISTED_PORTFOLIO_PREDICATE`) right now. One statement: the predicate, the params
   * (`artwork_count` = its media + collections, `hours_since_signup`) and the insert, so an
   * inactive, blocked or foreign portfolio inserts nothing. `true` only when a row was inserted.
   */
  async recordFirstPortfolioPublished(userId: number, portfolioId: number): Promise<boolean> {
    const result = await Query.raw(
      `INSERT INTO ${TABLES_ENUM.USER_MILESTONES} (user_id, key, params)
       SELECT p.user_id, $3, jsonb_build_object(
           'artwork_count',
             (SELECT COUNT(*)::int FROM ${TABLES_ENUM.PORTFOLIO_MEDIA} pm WHERE pm.portfolio_id = p.id)
             + (SELECT COUNT(*)::int FROM ${TABLES_ENUM.PORTFOLIO_COLLECTION} pc WHERE pc.portfolio_id = p.id),
           'hours_since_signup', FLOOR(EXTRACT(EPOCH FROM NOW() - u.created_at) / 3600)::int
         )
       FROM ${TABLES_ENUM.PORTFOLIOS} p
       JOIN ${TABLES_ENUM.USERS} u ON u.id = p.user_id
       WHERE p.id = $2 AND p.user_id = $1 AND ${PortfolioRepository.LISTED_PORTFOLIO_PREDICATE}
       ON CONFLICT (user_id, key) DO NOTHING
       RETURNING id;`,
      [userId, portfolioId, milestoneKey('first_portfolio_published')],
    );
    return rawRows(result).length > 0;
  }

  /**
   * Records `first_collection_created` when the user's collection is listed (the artist's
   * collections page rule, `LISTED_COLLECTION_PREDICATE`) right now. Same single-statement shape as
   * the portfolio one: a hidden, blocked or foreign collection inserts nothing. `true` only when a
   * row was inserted.
   */
  async recordFirstCollectionCreated(userId: number, collectionId: number): Promise<boolean> {
    const result = await Query.raw(
      `INSERT INTO ${TABLES_ENUM.USER_MILESTONES} (user_id, key, params)
       SELECT c.user_id, $3, jsonb_build_object(
           'artwork_count',
             (SELECT COUNT(*)::int FROM ${TABLES_ENUM.COLLECTION_MEDIA} cm WHERE cm.collection_id = c.id),
           'hours_since_signup', FLOOR(EXTRACT(EPOCH FROM NOW() - u.created_at) / 3600)::int
         )
       FROM ${TABLES_ENUM.COLLECTIONS} c
       JOIN ${TABLES_ENUM.USERS} u ON u.id = c.user_id
       WHERE c.id = $2 AND c.user_id = $1 AND ${CollectionRepository.LISTED_COLLECTION_PREDICATE}
       ON CONFLICT (user_id, key) DO NOTHING
       RETURNING id;`,
      [userId, collectionId, milestoneKey('first_collection_created')],
    );
    return rawRows(result).length > 0;
  }
}
