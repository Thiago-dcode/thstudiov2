import { UserSchema, UserCoreSchema } from "../schemas/user";
import { EnumType } from "../constants/enums";
import { CategoryBase } from "./category";
import { Role } from "./role";
import { FullPlan } from "./plan";
import { OffsetPaginationRequest } from "./request";
import { UserExtraData } from "./user-extra-data";
import { ProfileStatus } from "./profile-status";
import { Benefit } from "./benefit";

// Core user fields (no password/secrets, no profile display fields, no flat FK role_id).
// Always includes nested `role` from users ↔ roles join (see UserCoreRoleRow).
export type BaseUser = Omit<
  UserCoreSchema,
  | 'password'
  | 'twofa_code'
  | 'short_biography'
  | 'role_id'
> & {
  role: Pick<Role, 'id' | 'name'>;
};

// BaseUserWithSecrets includes the password field
export type BaseUserWithSecrets = BaseUser & {
  /** Null for accounts created through an OAuth provider, which never set one. */
  password: string | null;
  twofa_code?: string;
  twofa_attempts?: number;
};

// CompactUser: minimal user info (id, email, username)
export type CompactUser = Pick<UserSchema, 'id' | 'email' | 'username' | 'name' | 'surname'| 'benefit_id' | 'language'>;
// What anonymous visitors may see of an artist in compact form. `CompactUser` carries the
// account email for internal callers (mail relays, notifications) and must never be public.
export type PublicCompactUser = Pick<UserSchema, 'id' | 'username' | 'name' | 'surname'>;

// Full user with all profile fields, nested role + benefit (no raw FKs, no secrets).
export type User = Omit<
  UserSchema,
  'created_at' | 'updated_at' | 'password' | 'role_id' | 'benefit_id' | 'invitation_link_id'
> & {
  role: Pick<Role, 'id' | 'name'>;
  benefit: Benefit & {
    redeemed:boolean,
  } | null;
  // invitation_link: InvitationLink | null;
  /** Only on the owner's own read: `false` for accounts created through an OAuth provider. */
  has_password?: boolean;
};

export type ProfileAddress = {
  formated_address?: string | null;
  street?: string | null;
  city?: string | null;
  state?: string | null;
  country?: string | null;
  /** ISO 3166-1 alpha-2 — `PostalAddress.addressCountry` in the artist's structured data. */
  country_code?: string | null;
};

/** What the artist's public section pages list, so nav never links to an empty page. */
export type ArtistPublicSections = {
  /** Active, unblocked portfolios: the `/{u}/portfolios` list. */
  portfoliosActiveCount: number;
  /** Active, unblocked collections with at least one visible media: the `/{u}/collections` list. */
  collectionsActiveCount: number;
  /** Active, unblocked services: the `/{u}/services` list. */
  servicesActiveCount: number;
  /** Active, non-internal journals: the `/{u}/journals` list. */
  journalsActiveCount: number;
  /** An about_page row exists: `/{u}/about` renders the story, not its empty state. */
  has_about_page: boolean;
};

// Public-facing profile: excludes email/banned/banned_reason, never meant to leave the account owner's view.
export type UserProfile = Pick<UserSchema,
  | 'id' | 'name' | 'surname' | 'username'
  | 'avatar' | 'banner'
  | 'is_active' | 'short_biography' | 'biography' | 'profession' | 'is_featured'
  | 'phone_number' | 'facebook_link' | 'website_link' | 'instagram_link' | 'youtube_link'
  | 'seo_title' | 'seo_description' | 'seo_generated_at'
> & ArtistPublicSections & {
  address: ProfileAddress | null;
  categories: Omit<CategoryBase,'is_featured'>[];
  /**
   * Complete enough to be shared/indexed: a public portfolio or collection plus name and profession
   * (see `isArtistShareReady`). Drives `noindex` + the muted share card on incomplete profiles.
   */
  is_share_ready: boolean;
  /** Last profile edit (ISO) — `ProfilePage.dateModified`. */
  updated_at?: string | null;
};

export type CreateUserInput = Omit<
  UserSchema,
  | 'id' | 'created_at' | 'updated_at' | 'is_featured' | 'seo_title' | 'seo_description' | 'seo_generated_at'
  // Invitation drip state: set by DB defaults on insert and only written by the drip's own queries.
  | 'complete_account_invitation_started_at' | 'complete_account_invitation_sent_at' | 'complete_account_invitation_count'
>;

/** Body of `POST /api/v1/admin/users`. */
export type AdminCreateUserInput = {
  email: string;
  password: string;
  role_id: number;
  username?: string;
  name?: string;
  surname?: string;
  language?: EnumType<'LANGUAGE_CODE'>;
};
export type UpdateUserInput = Partial<CreateUserInput>;
export type UpdateUserInputWithAssets = Omit<UpdateUserInput, 'avatar' | 'banner'> & {
  categories?: (string | number)[]
  /** Upload ids from `POST /users/:id/upload-url`; the image itself went straight to S3. */
  avatar_upload_id?: string
  banner_upload_id?: string
  remove_banner?: boolean
}

/** Body for `POST /users/:id/upload-url` (avatar or banner). Answers a `CreateMediaUploadUrl`. */
export type CreateUserImageUploadUrlInput = {
  content_type: string
  size: number
}


export type UpdateUserPasswordInput = {
  old_password: string;
  new_password: string;
};

/** Owner-only account state the atelier reacts to (pending-deletion modal, deactivated label). */
export type UserAccountStatus = Pick<UserSchema, 'is_active' | 'deletion_requested_at'>;

export type UserMetrics = {
  extra_data: UserExtraData,
  active_plan: FullPlan,
  profile_status: ProfileStatus,
  account: UserAccountStatus,
}

/** Query for listing artists; the API always applies offset pagination (paginated is forced server-side). */
export type ArtistIndexRequest = OffsetPaginationRequest & {
  search?: string;
  is_featured?:boolean;
  /**
   * When `true` or omitted (default), returns only share-ready artists (`artistShareReadySql`).
   * When `false`, bypasses the share-ready gate and returns all visible public-role artists.
   */
  is_share_ready?: boolean;
  //Array of category slugs
  categories?: string[];
  /** Matches `addresses.city` (case-insensitive substring on API). */
  city?: string;
  /** Matches `addresses.state` (case-insensitive substring on API). */
  state?: string;
  /** Matches `addresses.country` (case-insensitive substring on API). */
  country?: string;
  lat?: number;
  lng?: number;
  radius_km?: number;
}

export type ArtistCard = {
  id: number;
  username: string;
  name?: string | null;
  surname?: string | null;
  avatar?: string;
  profession?: string | null;
  short_biography?: string | null;
  address: {
    city?: string | null;
    state?: string | null;
    country?: string | null;
  } | null;
  categories: Pick<CategoryBase, 'id' | 'name' | 'slug'>[];
  is_featured?: boolean;
}

/** Payload of the account-deletion queue jobs (hard delete, "deleted in 2 days" warning). */
export type AccountDeletionJobInput = { user_id: number };

/** One email of the "create your first portfolio" invitation drip (days 1, 7 and 14). */
export type CompleteAccountInvitationStep = 1 | 2 | 3;

/** Payload of the complete-account-invitation queue job. */
export type CompleteAccountInvitationJobInput = { user_id: number; step: CompleteAccountInvitationStep };

/** Where a user stands in the invitation drip, by the database clock (`UserRepository.getCompleteAccountInvitationState`). */
export type CompleteAccountInvitationState = {
  /** Invitation emails sent so far. */
  count: number;
  /** ARTIST, email validated, not banned, active, no pending deletion. */
  account_eligible: boolean;
  has_portfolio: boolean;
  has_collection: boolean;
  notifications_opted_out: boolean;
  /** The next step (`count + 1`) is due today, min gap included. */
  due: boolean;
  /** `complete_account_invitation_sent_at::text`, so a release restores it with no timezone drift. */
  previous_sent_at: string;
  email: string;
  name: string | null;
  language: EnumType<'LANGUAGE_CODE'>;
};

/** Body of `POST users/:id/deletion`. */
export type RequestAccountDeletionInput = {
  /** The 6-digit code emailed by `POST /users/:id/deletion/code`. Works with or without a password. */
  code: string;
  /** Stop the paid subscription's renewal now instead of on the day of the hard delete. */
  cancel_subscription?: boolean;
};

/** Answer of `POST /users/:id/deletion/code`. */
export type AccountDeletionCodeResult = {
  expires_at: Date;
  /** When a new code may be asked for. */
  resend_available_at: Date;
};

export type AccountDeletionRequestResult = {
  deletion_requested_at: Date;
  deletion_scheduled_for: Date;
};
